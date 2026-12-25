import { v, type Infer } from "convex/values";
import {
  missingAnswers,
  type ServiceOrderOutcome,
  type ServiceOrderType,
} from "@rlpapp/shared/manutencao/serviceOrders";
import { activitiesDue, hasChecksDue } from "@rlpapp/shared/manutencao/pmoc";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import {
  formAnswer,
  pmocActivity,
  pmocActivityResult,
  type signature,
  type visitProblem,
} from "../../schema/serviceOrders";
import { formRowValidator, listActiveForms, toFormRow } from "./forms";
import {
  cleanBlock,
  cleanLine,
  cleanSignature,
  cleanVisitPoint,
  clipLine,
  type VisitPoint,
} from "./input";
import { notifyOrder, officeContacts } from "./notices";
import { nextOrderNumber, orderLabel, orderRowValidator, toOrderRows } from "./orders";
import { rememberVisit, resolveSite, siteOptionValidator, toSiteOption } from "./sites";
import { hasFixedTime, placeValidator, placesOf, rememberVisitPlace } from "./places";
import { equipmentRowValidator, listPlanEquipment } from "./plans";
import { draftQuoteFromVisit } from "./repairQuoteDrafts";
import { finishRepair } from "./repairQuotes";
import { routineVisitAt } from "./recurringVisits";

// OS pelo app do técnico. O aparelho pode estar sem sinal: a visita chega
// inteira depois, com o `clientId` que ele gerou, e reenviar não duplica.

const OPEN_LIMIT = 100;
const RECENT_LIMIT = 30;
const MAX_CUSTOMERS = 2000;
const MAX_PHOTOS = 60;
const MAX_CHECKS = 200;
const MAX_ANSWERS = 80;
const MAX_PROBLEMS = 20;

export const pmocVisitValidator = v.object({
  unitName: v.string(),
  activities: v.array(pmocActivity),
  equipment: v.array(equipmentRowValidator),
});

export const openOrderValidator = v.object({
  ...orderRowValidator.fields,
  // O formulário que o escritório escolheu, na versão de quando a OS foi aberta:
  // editado ou arquivado depois, ele já não está no catálogo.
  form: v.union(formRowValidator, v.null()),
  // Visita já iniciada: outro aparelho (ou o app reinstalado) continua a mesma.
  clientId: v.union(v.string(), v.null()),
  // O que conferir numa visita de PMOC; vem junto para abrir sem sinal.
  pmoc: v.union(pmocVisitValidator, v.null()),
  siteNotes: v.union(v.string(), v.null()),
  // Para ordenar o dia pela rota no aparelho, mesmo sem sinal.
  position: v.union(placeValidator, v.null()),
  fixedTime: v.boolean(),
});

export const equipmentCheckInput = v.object({
  equipmentId: v.id("maintenancePlanEquipment"),
  results: v.array(pmocActivityResult),
  note: v.optional(v.string()),
  photoIds: v.array(v.id("_storage")),
});

async function pmocVisit(
  ctx: QueryCtx,
  order: Doc<"serviceOrders">
): Promise<Infer<typeof pmocVisitValidator> | null> {
  if (!order.planId || !order.competence) return null;
  const plan = await ctx.db.get("maintenancePlans", order.planId);
  if (!plan) return null;
  return {
    unitName: plan.name,
    activities: activitiesDue(plan.activities, plan.startCompetence, order.competence),
    equipment: (await listPlanEquipment(ctx, plan._id)).filter((item) => item.active),
  };
}

/** Agenda do técnico: o que está aberto, com o que precisa para preencher, e o que fez há pouco. */
export async function myAgenda(ctx: QueryCtx, user: Doc<"users">) {
  const byStatus = (status: Doc<"serviceOrders">["status"]) =>
    ctx.db
      .query("serviceOrders")
      .withIndex("by_technicianId_and_status_and_date", (q) =>
        q.eq("technicianId", user._id).eq("status", status)
      );
  const openOrders: Doc<"serviceOrders">[] = [
    ...(await byStatus("in_progress").take(OPEN_LIMIT)),
    ...(await byStatus("scheduled").take(OPEN_LIMIT)),
  ];
  const rows = await toOrderRows(ctx, openOrders);
  const places = await placesOf(ctx, openOrders);
  const open: Infer<typeof openOrderValidator>[] = [];
  for (const [index, row] of rows.entries()) {
    const order = openOrders[index];
    const form = order.formId ? await ctx.db.get("serviceOrderForms", order.formId) : null;
    const site = order.siteId ? await ctx.db.get("maintenanceSites", order.siteId) : null;
    open.push({
      ...row,
      form: form ? toFormRow(form) : null,
      clientId: order.clientId ?? null,
      pmoc: await pmocVisit(ctx, order),
      siteNotes: site?.notes ?? null,
      position: places[index],
      fixedTime: hasFixedTime(order),
    });
  }
  const recent = await byStatus("completed").order("desc").take(RECENT_LIMIT);
  return { open, recent: await toOrderRows(ctx, recent) };
}

export const fieldCustomerValidator = v.object({
  _id: v.id("customers"),
  name: v.string(),
  address: v.union(v.string(), v.null()),
  sites: v.array(siteOptionValidator),
});

/** Clientes, com os locais deles, e formulários para abrir uma OS em campo, guardados no aparelho. */
export async function fieldCatalog(ctx: QueryCtx) {
  const customers = await ctx.db
    .query("customers")
    .withIndex("by_active", (q) => q.eq("active", true))
    .take(MAX_CUSTOMERS);
  const sites = await ctx.db
    .query("maintenanceSites")
    .withIndex("by_active", (q) => q.eq("active", true))
    .take(MAX_CUSTOMERS);
  const byCustomer = new Map<Id<"customers">, Doc<"maintenanceSites">[]>();
  for (const site of sites) {
    byCustomer.set(site.customerId, [...(byCustomer.get(site.customerId) ?? []), site]);
  }
  return {
    customers: customers
      .map((customer) => ({
        _id: customer._id,
        name: customer.name,
        address: customer.address ?? null,
        sites: (byCustomer.get(customer._id) ?? [])
          .map(toSiteOption)
          .sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { numeric: true })),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    forms: await listActiveForms(ctx),
  };
}

export type VisitIdentity = {
  clientId: string;
  /** OS agendada que o técnico está atendendo; ausente quando ele abre uma no local. */
  orderId?: Id<"serviceOrders">;
  type: ServiceOrderType;
  customerId?: Id<"customers">;
  customerName?: string;
  siteId?: Id<"maintenanceSites">;
  address?: string;
};

/** A OS aceita a visita deste técnico: é dele ou não tem dono, e não terminou. */
function acceptsVisit(order: Doc<"serviceOrders">, user: Doc<"users">): boolean {
  if (order.technicianId && order.technicianId !== user._id) return false;
  return order.status !== "completed" && order.clientId === undefined;
}

/**
 * O local da visita. A que veio do aparelho não é recusada por causa dele: se
 * o local foi arquivado ou não é do cliente, o app decide como se ninguém tivesse
 * escolhido, e o escritório corrige depois.
 */
async function visitSite(
  ctx: MutationCtx,
  user: Doc<"users">,
  customer: Doc<"customers"> | null,
  scheduled: Doc<"serviceOrders"> | null,
  visit: VisitIdentity
): Promise<Doc<"maintenanceSites"> | null> {
  if (!customer) return null;
  const chosen = scheduled?.siteId ?? visit.siteId;
  const site = chosen ? await ctx.db.get("maintenanceSites", chosen) : null;
  if (site?.active && site.customerId === customer._id) return site;
  return await resolveSite(ctx, user, customer, {
    address: clipLine(visit.address, 200) || scheduled?.address,
  });
}

/**
 * Acha a OS desta visita ou abre uma. Se a OS agendada mudou de técnico ou foi
 * concluída enquanto o aparelho estava sem sinal, a visita vira uma OS própria:
 * o trabalho feito não se perde e o de outro técnico não é sobrescrito.
 */
async function resolveVisitOrder(
  ctx: MutationCtx,
  user: Doc<"users">,
  visit: VisitIdentity,
  checkIn: VisitPoint
): Promise<Doc<"serviceOrders">> {
  if (!/^[\w-]{8,80}$/.test(visit.clientId)) throw ruleViolation("Identificador da visita inválido");
  const known = await ctx.db
    .query("serviceOrders")
    .withIndex("by_clientId", (q) => q.eq("clientId", visit.clientId))
    .first();
  if (known) {
    if (known.technicianId !== user._id) throw notFound("Ordem de serviço não encontrada");
    return known;
  }
  const now = Date.now();
  const scheduled = visit.orderId ? await ctx.db.get("serviceOrders", visit.orderId) : null;
  // Preventiva aberta no local: se a rotina já tinha agendado, é aquela.
  const routineVisit =
    !visit.orderId && visit.customerId && visit.type === "preventive"
      ? await routineVisitAt(ctx, visit.customerId, user._id, checkIn.at, visit.siteId)
      : null;
  const accepted = scheduled && acceptsVisit(scheduled, user) ? scheduled : routineVisit;
  if (accepted) {
    await ctx.db.patch("serviceOrders", accepted._id, {
      clientId: visit.clientId,
      technicianId: user._id,
      checkIn,
      date: checkIn.at,
      updatedAt: now,
      // A cancelada continua cancelada até a visita ser concluída de fato.
      ...(accepted.status === "scheduled" ? { status: "in_progress" as const } : {}),
    });
    return (await ctx.db.get("serviceOrders", accepted._id))!;
  }

  const customerId = scheduled?.customerId ?? visit.customerId;
  const customer = customerId ? await ctx.db.get("customers", customerId) : null;
  const customerName =
    customer?.name ?? scheduled?.customerName ?? cleanLine(visit.customerName, 120, "Cliente");
  if (!customerName) throw ruleViolation("Informe o cliente");
  const type = scheduled?.type ?? visit.type;
  if (type === "pmoc" && !scheduled) throw ruleViolation("A OS de PMOC sai do plano do cliente");
  const site = await visitSite(ctx, user, customer, scheduled, visit);
  const orderId = await ctx.db.insert("serviceOrders", {
    number: await nextOrderNumber(ctx),
    clientId: visit.clientId,
    type,
    status: "in_progress",
    customerId: customer?._id,
    customerName,
    siteId: site?._id,
    siteName: site?.name,
    address:
      clipLine(visit.address, 200) || scheduled?.address || site?.address || customer?.address,
    technicianId: user._id,
    date: checkIn.at,
    checkIn,
    planId: scheduled?.planId,
    routineId: scheduled?.routineId,
    competence: scheduled?.competence,
    formId: scheduled?.formId,
    repairQuoteId: scheduled?.repairQuoteId,
    pendingOpen: false,
    createdByUserId: user._id,
    createdAt: now,
    updatedAt: now,
  });
  const order = (await ctx.db.get("serviceOrders", orderId))!;
  await logAudit(ctx, user, {
    action: "service_order.create",
    tableName: "serviceOrders",
    recordId: orderId,
    entityLabel: orderLabel(order),
    source: "campo",
  });
  return order;
}

/** Check-in com sinal: o escritório já vê o técnico no cliente. */
export async function checkInVisit(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: VisitIdentity & { checkIn: VisitPoint }
): Promise<Id<"serviceOrders">> {
  const checkIn = cleanVisitPoint(input.checkIn, Date.now());
  const order = await resolveVisitOrder(ctx, user, input, checkIn);
  return order._id;
}

export type CompleteVisitInput = VisitIdentity & {
  checkIn: VisitPoint;
  checkOut: VisitPoint;
  formId?: Id<"serviceOrderForms">;
  answers: Infer<typeof formAnswer>[];
  equipmentChecks: Infer<typeof equipmentCheckInput>[];
  problems?: Infer<typeof visitProblem>[];
  report?: string;
  outcome: ServiceOrderOutcome;
  pendingNote?: string;
  technicianSignature?: Infer<typeof signature>;
  customerSignature?: Infer<typeof signature>;
};

async function cleanAnswers(
  ctx: QueryCtx,
  input: Pick<CompleteVisitInput, "formId" | "answers">
): Promise<Infer<typeof formAnswer>[]> {
  if (!input.formId) return [];
  const form = await ctx.db.get("serviceOrderForms", input.formId);
  if (!form) throw notFound("Formulário não encontrado");
  if (input.answers.length > MAX_ANSWERS) throw ruleViolation("Respostas demais no formulário");
  const known = new Set(form.questions.map((question) => question.id));
  const answers = input.answers
    .filter((answer) => known.has(answer.questionId))
    .map((answer) => ({
      ...answer,
      ...(answer.text === undefined ? {} : { text: cleanBlock(answer.text, 4000, "Resposta") }),
    }));
  // Foto obrigatória é cobrada no aparelho: aqui ela pode ter sumido da memória
  // do celular, e recusar prenderia a visita inteira na fila.
  const missing = missingAnswers(form.questions, answers).filter(
    (question) => question.kind !== "photo"
  );
  if (missing.length > 0) throw ruleViolation(`Falta responder: ${missing[0].label}`);
  return answers;
}

function cleanProblems(problems: CompleteVisitInput["problems"] = []): Infer<typeof visitProblem>[] {
  if (problems.length > MAX_PROBLEMS) throw ruleViolation("Problemas demais nesta visita");
  return problems.map((problem) => {
    const description = cleanBlock(problem.description, 1000, "Problema");
    if (!description) throw ruleViolation("Descreva o problema encontrado");
    return {
      description,
      equipment: clipLine(problem.equipment, 120) || undefined,
      stopped: problem.stopped,
      photoIds: problem.photoIds,
    };
  });
}

async function saveEquipmentChecks(
  ctx: MutationCtx,
  order: Doc<"serviceOrders">,
  checks: CompleteVisitInput["equipmentChecks"]
): Promise<void> {
  if (checks.length > MAX_CHECKS) throw ruleViolation("Equipamentos demais nesta visita");
  const seen = new Set<string>();
  for (const check of checks) {
    if (seen.has(check.equipmentId)) continue;
    seen.add(check.equipmentId);
    const equipment = await ctx.db.get("maintenancePlanEquipment", check.equipmentId);
    if (!equipment || equipment.planId !== order.planId) {
      throw ruleViolation("Um dos equipamentos não é deste plano de PMOC");
    }
    if (check.results.length > 100) throw ruleViolation("Atividades demais neste equipamento");
    await ctx.db.insert("serviceOrderEquipmentChecks", {
      orderId: order._id,
      equipmentId: equipment._id,
      equipmentLabel: `${equipment.tag} · ${equipment.description}`,
      environment: equipment.environment,
      results: check.results.map((result) => ({
        ...result,
        label: cleanLine(result.label, 200, "Atividade"),
      })),
      note: cleanBlock(check.note, 1000, "Observação") || undefined,
      photoIds: check.photoIds,
    });
  }
}

/** Check-out: grava a visita inteira. Repetir o envio devolve a mesma OS. */
export async function completeVisit(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: CompleteVisitInput
): Promise<Id<"serviceOrders">> {
  const now = Date.now();
  const checkIn = cleanVisitPoint(input.checkIn, now);
  const order = await resolveVisitOrder(ctx, user, input, checkIn);
  if (order.status === "completed") return order._id;

  const problems = cleanProblems(input.problems);
  const photoCount =
    input.answers.reduce((sum, answer) => sum + (answer.photoIds?.length ?? 0), 0) +
    input.equipmentChecks.reduce((sum, check) => sum + check.photoIds.length, 0) +
    problems.reduce((sum, problem) => sum + problem.photoIds.length, 0);
  if (photoCount > MAX_PHOTOS) throw ruleViolation(`Use até ${MAX_PHOTOS} fotos por visita`);

  // O formulário escolhido pelo escritório vale mais que o do aparelho.
  const formId = order.formId ?? input.formId;
  const answers = await cleanAnswers(ctx, { formId, answers: input.answers });
  const report = cleanBlock(input.report, 8000, "Relatório");
  const pendingNote = cleanBlock(input.pendingNote, 1000, "Pendência");
  const pending = input.outcome !== "done";
  if (pending && !pendingNote) throw ruleViolation("Diga o que ficou pendente");
  if (order.planId) {
    if (!pending && !input.equipmentChecks.some((check) => check.results.length > 0)) {
      // Foto e observação sozinhas não contam como conferência.
      const due = await pmocVisit(ctx, order);
      if (due && hasChecksDue(due.activities, due.equipment)) {
        throw ruleViolation("Confira ao menos um equipamento do plano");
      }
      if (!report) throw ruleViolation("Escreva o que foi feito na visita");
    }
    await saveEquipmentChecks(ctx, order, input.equipmentChecks);
  } else if (!formId && !report) {
    throw ruleViolation("Escreva o que foi feito na visita");
  }

  const checkOut = cleanVisitPoint(input.checkOut, now);
  await ctx.db.patch("serviceOrders", order._id, {
    status: "completed",
    canceledAt: undefined,
    cancelReason: undefined,
    checkIn,
    checkOut: { ...checkOut, at: Math.max(checkOut.at, checkIn.at) },
    date: checkIn.at,
    formId,
    answers,
    report: report || undefined,
    outcome: input.outcome,
    problems: problems.length > 0 ? problems : undefined,
    pendingNote: pending ? pendingNote : undefined,
    pendingOpen: pending,
    technicianSignature: cleanSignature(input.technicianSignature),
    customerSignature: cleanSignature(input.customerSignature),
    updatedAt: now,
  });
  await rememberVisitPlace(ctx, order.address, checkIn);
  if (order.siteId) await rememberVisit(ctx, order.siteId, checkIn.at);
  if (order.routineId) {
    await ctx.db.patch("maintenanceRoutines", order.routineId, { lastVisitAt: checkIn.at });
  }
  await logAudit(ctx, user, {
    action: "service_order.complete",
    tableName: "serviceOrders",
    recordId: order._id,
    entityLabel: orderLabel(order),
    source: "campo",
  });
  if (problems.length > 0) await draftQuoteFromVisit(ctx, user, order._id);
  if (!pending && order.repairQuoteId) await finishRepair(ctx, user, order.repairQuoteId);
  if (pending) {
    await notifyOrder(
      ctx,
      order,
      await officeContacts(ctx, order, user._id),
      { kind: "N22", title: "OS com pendência", body: `${orderLabel(order)}. ${pendingNote}` },
      user._id
    );
  }
  return order._id;
}
