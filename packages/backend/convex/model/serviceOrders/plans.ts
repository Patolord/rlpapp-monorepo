import { v, type Infer } from "convex/values";
import {
  competencesBetween,
  isCompetence,
  type PmocActivity,
} from "@rlpapp/shared/manutencao/pmoc";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { pmocActivity } from "../../schema/serviceOrders";
import { cleanBlock, cleanLine } from "./input";
import {
  equipmentCheckValidator,
  loadEquipmentChecks,
  orderRowValidator,
  requireTechnician,
  toOrderRows,
  userName,
  type UserNames,
} from "./orders";
import { resolveSite, siteAfterEdit } from "./sites";
import { cancelVisits, ensureVisits, moveVisits } from "./recurringVisits";

// Planos de PMOC: cliente, unidade, equipamentos, atividades e responsável
// técnico. As visitas de cada mês saem de `recurringVisits.ts`.

const MAX_PLANS = 500;
export const MAX_EQUIPMENT = 200;
const MAX_ACTIVITIES = 60;
/** Vigência máxima de um plano: 5 anos. */
const MAX_PLAN_MONTHS = 60;
const REPORT_MONTHS = 12;

export const equipmentRowValidator = v.object({
  _id: v.id("maintenancePlanEquipment"),
  tag: v.string(),
  description: v.string(),
  environment: v.union(v.string(), v.null()),
  capacity: v.union(v.string(), v.null()),
  // Veio da obra em que a RLP instalou.
  projectEquipmentId: v.union(v.id("projectEquipment"), v.null()),
  active: v.boolean(),
});

export const planRowValidator = v.object({
  _id: v.id("maintenancePlans"),
  customerId: v.id("customers"),
  customerName: v.string(),
  siteId: v.union(v.id("maintenanceSites"), v.null()),
  siteName: v.union(v.string(), v.null()),
  name: v.string(),
  address: v.union(v.string(), v.null()),
  startCompetence: v.string(),
  endCompetence: v.string(),
  visitDay: v.number(),
  technicianId: v.union(v.id("users"), v.null()),
  technicianName: v.union(v.string(), v.null()),
  active: v.boolean(),
  equipmentCount: v.number(),
});

export const planDetailValidator = v.object({
  ...planRowValidator.fields,
  customerTaxId: v.union(v.string(), v.null()),
  responsibleName: v.string(),
  responsibleRegistry: v.string(),
  responsibleArt: v.union(v.string(), v.null()),
  activities: v.array(pmocActivity),
  notes: v.union(v.string(), v.null()),
  equipment: v.array(equipmentRowValidator),
  visits: v.array(orderRowValidator),
});

export const planReportVisitValidator = v.object({
  order: orderRowValidator,
  checks: v.array(equipmentCheckValidator.omit("photos")),
});

export async function listPlanEquipment(
  ctx: QueryCtx,
  planId: Id<"maintenancePlans">
): Promise<Infer<typeof equipmentRowValidator>[]> {
  const equipment = await ctx.db
    .query("maintenancePlanEquipment")
    .withIndex("by_planId", (q) => q.eq("planId", planId))
    .take(MAX_EQUIPMENT);
  return equipment
    .map((item) => ({
      _id: item._id,
      tag: item.tag,
      description: item.description,
      environment: item.environment ?? null,
      capacity: item.capacity ?? null,
      projectEquipmentId: item.projectEquipmentId ?? null,
      active: item.active,
    }))
    .sort((a, b) => a.tag.localeCompare(b.tag, "pt-BR", { numeric: true }));
}

async function toPlanRow(
  ctx: QueryCtx,
  plan: Doc<"maintenancePlans">,
  names: UserNames
): Promise<Infer<typeof planRowValidator>> {
  const customer = await ctx.db.get("customers", plan.customerId);
  const site = plan.siteId ? await ctx.db.get("maintenanceSites", plan.siteId) : null;
  const equipment = await listPlanEquipment(ctx, plan._id);
  return {
    _id: plan._id,
    customerId: plan.customerId,
    customerName: customer?.name ?? "Cliente removido",
    siteId: site?._id ?? null,
    siteName: site?.name ?? null,
    name: plan.name,
    address: plan.address ?? null,
    startCompetence: plan.startCompetence,
    endCompetence: plan.endCompetence,
    visitDay: plan.visitDay,
    technicianId: plan.technicianId ?? null,
    technicianName: plan.technicianId ? await userName(ctx, names, plan.technicianId) : null,
    active: plan.active,
    equipmentCount: equipment.filter((item) => item.active).length,
  };
}

export async function listPlans(ctx: QueryCtx): Promise<Infer<typeof planRowValidator>[]> {
  const plans = await ctx.db.query("maintenancePlans").order("desc").take(MAX_PLANS);
  const names: UserNames = new Map();
  const rows = [];
  for (const plan of plans) rows.push(await toPlanRow(ctx, plan, names));
  return rows;
}

export async function loadPlan(
  ctx: QueryCtx,
  planId: Id<"maintenancePlans">
): Promise<Doc<"maintenancePlans">> {
  const plan = await ctx.db.get("maintenancePlans", planId);
  if (!plan) throw notFound("Plano de PMOC não encontrado");
  return plan;
}

export async function getPlan(
  ctx: QueryCtx,
  planId: Id<"maintenancePlans">
): Promise<Infer<typeof planDetailValidator> | null> {
  const plan = await ctx.db.get("maintenancePlans", planId);
  if (!plan) return null;
  const customer = await ctx.db.get("customers", plan.customerId);
  const visits = await ctx.db
    .query("serviceOrders")
    .withIndex("by_planId_and_competence", (q) => q.eq("planId", planId))
    .order("desc")
    .take(MAX_PLAN_MONTHS * 2);
  return {
    ...(await toPlanRow(ctx, plan, new Map())),
    customerTaxId: customer?.taxId ?? null,
    responsibleName: plan.responsibleName,
    responsibleRegistry: plan.responsibleRegistry,
    responsibleArt: plan.responsibleArt ?? null,
    activities: plan.activities,
    notes: plan.notes ?? null,
    equipment: await listPlanEquipment(ctx, planId),
    visits: await toOrderRows(ctx, visits),
  };
}

/** Visitas concluídas de um período (até 12 meses), com o que foi conferido em cada equipamento. */
export async function planReport(
  ctx: QueryCtx,
  input: { planId: Id<"maintenancePlans">; from: string; to: string }
): Promise<Infer<typeof planReportVisitValidator>[]> {
  await loadPlan(ctx, input.planId);
  if (!isCompetence(input.from) || !isCompetence(input.to)) {
    throw ruleViolation("Informe o período do relatório");
  }
  const months = competencesBetween(input.from, input.to).length;
  if (months === 0 || months > REPORT_MONTHS) {
    throw ruleViolation(`O relatório cobre de 1 a ${REPORT_MONTHS} meses`);
  }
  const orders = await ctx.db
    .query("serviceOrders")
    .withIndex("by_planId_and_competence", (q) =>
      q.eq("planId", input.planId).gte("competence", input.from).lte("competence", input.to)
    )
    .take(REPORT_MONTHS * 2);
  const completed = orders.filter((order) => order.status === "completed");
  const rows = await toOrderRows(ctx, completed);
  const visits = [];
  for (const order of rows) {
    const checks = await loadEquipmentChecks(ctx, order._id);
    visits.push({
      order,
      checks: checks.map((check) => ({
        equipmentId: check.equipmentId,
        equipmentLabel: check.equipmentLabel,
        environment: check.environment ?? null,
        results: check.results,
        note: check.note ?? null,
      })),
    });
  }
  return visits;
}

export type PlanInput = {
  /** Ausente ao editar: continua no mesmo local. */
  siteId?: Id<"maintenanceSites">;
  name: string;
  address?: string;
  startCompetence: string;
  endCompetence: string;
  visitDay: number;
  technicianId?: Id<"users">;
  responsibleName: string;
  responsibleRegistry: string;
  responsibleArt?: string;
  activities: PmocActivity[];
  notes?: string;
};

function cleanActivities(activities: PmocActivity[]): PmocActivity[] {
  if (activities.length === 0) throw ruleViolation("Inclua ao menos uma atividade");
  if (activities.length > MAX_ACTIVITIES) {
    throw ruleViolation(`Use até ${MAX_ACTIVITIES} atividades por plano`);
  }
  const ids = new Set<string>();
  return activities.map((activity) => {
    const label = cleanLine(activity.label, 200, "Atividade");
    if (!label) throw ruleViolation("Escreva o texto de todas as atividades");
    if (!activity.id || ids.has(activity.id)) throw ruleViolation(`Atividade repetida: ${label}`);
    ids.add(activity.id);
    return { id: activity.id, label, frequency: activity.frequency };
  });
}

async function cleanPlan(ctx: QueryCtx, input: PlanInput) {
  const name = cleanLine(input.name, 120, "Unidade");
  if (!name) throw ruleViolation("Informe a unidade atendida");
  if (!isCompetence(input.startCompetence) || !isCompetence(input.endCompetence)) {
    throw ruleViolation("Informe a vigência do plano");
  }
  const months = competencesBetween(input.startCompetence, input.endCompetence).length;
  if (months === 0) throw ruleViolation("O fim da vigência vem antes do início");
  if (months > MAX_PLAN_MONTHS) throw ruleViolation("A vigência vai até 5 anos");
  if (!Number.isInteger(input.visitDay) || input.visitDay < 1 || input.visitDay > 28) {
    throw ruleViolation("O dia da visita vai de 1 a 28");
  }
  const responsibleName = cleanLine(input.responsibleName, 120, "Responsável técnico");
  const responsibleRegistry = cleanLine(input.responsibleRegistry, 60, "Registro");
  if (!responsibleName || !responsibleRegistry) {
    throw ruleViolation("Informe o responsável técnico e o registro no conselho");
  }
  if (input.technicianId) await requireTechnician(ctx, input.technicianId);
  return {
    name,
    address: cleanLine(input.address, 200, "Endereço") || undefined,
    startCompetence: input.startCompetence,
    endCompetence: input.endCompetence,
    visitDay: input.visitDay,
    technicianId: input.technicianId,
    responsibleName,
    responsibleRegistry,
    responsibleArt: cleanLine(input.responsibleArt, 60, "ART") || undefined,
    activities: cleanActivities(input.activities),
    notes: cleanBlock(input.notes, 2000, "Observações") || undefined,
  };
}

export async function createPlan(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: PlanInput & { customerId: Id<"customers"> }
): Promise<Id<"maintenancePlans">> {
  const customer = await ctx.db.get("customers", input.customerId);
  if (!customer) throw notFound("Cliente não encontrado");
  const fields = await cleanPlan(ctx, input);
  const site = await resolveSite(ctx, user, customer, {
    siteId: input.siteId,
    address: fields.address,
  });
  const now = Date.now();
  const planId = await ctx.db.insert("maintenancePlans", {
    ...fields,
    address: fields.address ?? site?.address ?? customer.address,
    customerId: customer._id,
    siteId: site?._id,
    active: true,
    createdByUserId: user._id,
    createdAt: now,
    updatedAt: now,
  });
  await logAudit(ctx, user, {
    action: "maintenance_plan.create",
    tableName: "maintenancePlans",
    recordId: planId,
    entityLabel: `${customer.name} · ${fields.name}`,
  });
  await ensureVisits(ctx, [{ kind: "plan", doc: await loadPlan(ctx, planId) }], now, user._id);
  return planId;
}

export async function updatePlan(
  ctx: MutationCtx,
  user: Doc<"users">,
  planId: Id<"maintenancePlans">,
  input: PlanInput
): Promise<void> {
  const before = await loadPlan(ctx, planId);
  if (!before.active) throw ruleViolation("Este plano foi encerrado");
  const site = await siteAfterEdit(ctx, before, input.siteId);
  const fields = await cleanPlan(ctx, input);
  const now = Date.now();
  await ctx.db.patch("maintenancePlans", planId, {
    ...fields,
    siteId: site?._id,
    address: fields.address ?? site?.address,
    updatedAt: now,
  });
  const after = await loadPlan(ctx, planId);
  await moveVisits(ctx, before, { kind: "plan", doc: after }, now, user._id);
  await ensureVisits(ctx, [{ kind: "plan", doc: after }], now, user._id);
  await logAudit(ctx, user, {
    action: "maintenance_plan.update",
    tableName: "maintenancePlans",
    recordId: planId,
    entityLabel: after.name,
  });
}

/** Encerra o plano e cancela as visitas que ainda não começaram. */
export async function closePlan(
  ctx: MutationCtx,
  user: Doc<"users">,
  planId: Id<"maintenancePlans">
): Promise<void> {
  const plan = await loadPlan(ctx, planId);
  if (!plan.active) return;
  const now = Date.now();
  await ctx.db.patch("maintenancePlans", planId, { active: false, updatedAt: now });
  await cancelVisits(ctx, { kind: "plan", doc: plan }, "Plano de PMOC encerrado", now, user._id);
  await logAudit(ctx, user, {
    action: "maintenance_plan.close",
    tableName: "maintenancePlans",
    recordId: planId,
    entityLabel: plan.name,
  });
}

export async function saveEquipment(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    planId: Id<"maintenancePlans">;
    equipmentId?: Id<"maintenancePlanEquipment">;
    tag: string;
    description: string;
    environment?: string;
    capacity?: string;
    active: boolean;
  }
): Promise<Id<"maintenancePlanEquipment">> {
  const plan = await loadPlan(ctx, input.planId);
  const tag = cleanLine(input.tag, 40, "Identificação");
  const description = cleanLine(input.description, 120, "Equipamento");
  if (!tag || !description) throw ruleViolation("Informe a identificação e o equipamento");
  const siblings = await listPlanEquipment(ctx, plan._id);
  if (siblings.some((item) => item._id !== input.equipmentId && item.tag === tag)) {
    throw ruleViolation(`Já existe um equipamento "${tag}" neste plano`);
  }
  const fields = {
    tag,
    description,
    environment: cleanLine(input.environment, 80, "Ambiente") || undefined,
    capacity: cleanLine(input.capacity, 40, "Capacidade") || undefined,
    active: input.active,
  };
  let equipmentId = input.equipmentId;
  if (equipmentId) {
    if (!siblings.some((item) => item._id === equipmentId)) {
      throw notFound("Equipamento não encontrado neste plano");
    }
    await ctx.db.patch("maintenancePlanEquipment", equipmentId, fields);
  } else {
    if (siblings.length >= MAX_EQUIPMENT) {
      throw ruleViolation(`Use até ${MAX_EQUIPMENT} equipamentos por plano`);
    }
    equipmentId = await ctx.db.insert("maintenancePlanEquipment", {
      planId: plan._id,
      ...fields,
      createdAt: Date.now(),
    });
  }
  await logAudit(ctx, user, {
    action: "maintenance_plan.equipment",
    tableName: "maintenancePlanEquipment",
    recordId: equipmentId,
    entityLabel: `${plan.name} · ${tag}`,
  });
  return equipmentId;
}
