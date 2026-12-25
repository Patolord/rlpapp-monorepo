import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { pmocActivity, serviceOrderOutcome, serviceOrderType } from "../../schema/serviceOrders";
import { openLink, type OpenedLink } from "./customerLinks";
import { customerReportValidator, toCustomerReport } from "./customerReport";
import { equipmentCheckValidator, loadEquipmentChecks, technicianNameOf, type UserNames } from "./orders";
import { hasFixedTime } from "./places";
import { listPlanEquipment, planReport } from "./plans";
import { startOfDay } from "./recurringVisits";
import { sentQuotesOfCustomer } from "./repairQuotes";
import { siteEquipment } from "./siteEquipment";
import { siteOptionValidator, sitesOfCustomer, toSiteOption } from "./sites";

// O que o cliente vê pelo link dele, sem entrar no app. Cada leitura parte do
// link e só alcança o que é daquele cliente. Ficam de fora a descrição interna
// da OS, as orientações do local, a conversa, o GPS, os contatos e o nome do técnico de uma visita que
// ainda não aconteceu.

const SEARCHED_ORDERS = 400;
const SHOWN_VISITS = 120;
const SHOWN_UPCOMING = 12;
const UPCOMING_MS = 366 * 24 * 60 * 60 * 1000;
const MAX_PLANS = 50;
const SEARCHED_REQUESTS = 200;
const SHOWN_REQUESTS = 20;
const SHOWN_QUOTES = 30;
/** Acima disto, os equipamentos só saem depois de escolher um local. */
const SITES_AT_ONCE = 5;

const nullable = {
  text: v.union(v.string(), v.null()),
  time: v.union(v.number(), v.null()),
};

const visitValidator = v.object({
  _id: v.id("serviceOrders"),
  number: v.number(),
  type: serviceOrderType,
  date: v.number(),
  place: nullable.text,
  technicianName: nullable.text,
  outcome: v.union(serviceOrderOutcome, v.null()),
  // O que ficou por resolver; `null` quando nada ficou ou já se resolveu.
  pendingNote: nullable.text,
  /** Há relatório para abrir; a visita importada só mostra a data, o tipo e quem foi. */
  hasReport: v.boolean(),
});

const equipmentValidator = v.object({
  key: v.string(),
  // Só o que está num plano de PMOC tem identificação.
  tag: nullable.text,
  description: v.string(),
  environment: nullable.text,
  capacity: nullable.text,
  place: nullable.text,
  installedAt: nullable.time,
  lastCheckedAt: nullable.time,
});

export const customerEquipmentValidator = v.object({
  // Há locais demais para listar tudo: a página pede que se escolha um.
  chooseSite: v.boolean(),
  items: v.array(equipmentValidator),
});
type CustomerEquipment = Infer<typeof customerEquipmentValidator>;

export const requestProgress = v.union(
  v.literal("received"),
  v.literal("scheduled"),
  v.literal("in_progress"),
  v.literal("done"),
  v.literal("closed")
);

export const customerPageValidator = v.object({
  customerName: v.string(),
  expiresAt: v.number(),
  // Os locais entre os quais dá para escolher (só um, quando o link é de um só).
  sites: v.array(siteOptionValidator),
  /** Um técnico está no cliente agora. */
  inProgress: v.boolean(),
  upcoming: v.array(
    v.object({
      number: v.number(),
      type: serviceOrderType,
      date: v.number(),
      // A hora foi combinada; senão, só o dia vale.
      fixedTime: v.boolean(),
      place: nullable.text,
    })
  ),
  visits: v.array(visitValidator),
  plans: v.array(
    v.object({
      _id: v.id("maintenancePlans"),
      name: v.string(),
      address: nullable.text,
      startCompetence: v.string(),
      endCompetence: v.string(),
      responsibleName: v.string(),
      active: v.boolean(),
      equipmentCount: v.number(),
      lastVisitAt: nullable.time,
    })
  ),
  quotes: v.array(
    v.object({
      number: v.number(),
      problem: v.string(),
      place: nullable.text,
      totalCents: v.number(),
      sentAt: nullable.time,
      validUntil: nullable.time,
      approved: v.union(v.boolean(), v.null()),
      // Abre o orçamento, onde o cliente aprova ou recusa.
      token: v.string(),
    })
  ),
  requests: v.array(
    v.object({
      _id: v.id("customerRequests"),
      text: v.string(),
      equipmentLabel: nullable.text,
      createdAt: v.number(),
      progress: requestProgress,
      visitDate: nullable.time,
      reply: nullable.text,
    })
  ),
});
type CustomerPage = Infer<typeof customerPageValidator>;

/** O que a página alcança: o cliente do link e, quando houver, um local só. */
export type Scope = OpenedLink & { siteId: Id<"maintenanceSites"> | null };

/**
 * Abre o link e escolhe o local. Um link de local único ignora o pedido e fica
 * no dele; nos outros, o local pedido tem de ser do mesmo cliente.
 */
export async function openScope(
  ctx: QueryCtx,
  input: { token: string; siteId?: string }
): Promise<Scope | null> {
  const opened = await openLink(ctx, input.token);
  if (!opened) return null;
  if (opened.link.siteId) return { ...opened, siteId: opened.link.siteId };
  if (!input.siteId) return { ...opened, siteId: null };
  const siteId = ctx.db.normalizeId("maintenanceSites", input.siteId);
  const site = siteId ? await ctx.db.get("maintenanceSites", siteId) : null;
  if (!site?.active || site.customerId !== opened.customer._id) return null;
  return { ...opened, site, siteId: site._id };
}

/**
 * O texto de uma visita importada traz todas as colunas da planilha, que podem
 * ter anotação interna: o cliente vê que ela aconteceu, não o que está escrito.
 */
const isImported = (order: Doc<"serviceOrders">) => order.externalSource !== undefined;

/** O registro é deste cliente e, no link de um local só, deste local? */
function inScope(
  { customer, siteId }: Scope,
  row: { customerId?: Id<"customers">; siteId?: Id<"maintenanceSites"> }
): boolean {
  return row.customerId === customer._id && (siteId === null || row.siteId === siteId);
}

async function scopePlans(ctx: QueryCtx, scope: Scope) {
  const plans = await ctx.db
    .query("maintenancePlans")
    .withIndex("by_customerId", (q) => q.eq("customerId", scope.customer._id))
    .order("desc")
    .take(MAX_PLANS);
  return plans
    .filter((plan) => inScope(scope, plan))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

/** OS do cliente ou, com um local escolhido, as dele. */
async function scopeOrders(
  ctx: QueryCtx,
  scope: Scope,
  range: { from: number; to: number },
  direction: "asc" | "desc"
): Promise<Doc<"serviceOrders">[]> {
  const { customer, siteId } = scope;
  const orders = siteId
    ? ctx.db
        .query("serviceOrders")
        .withIndex("by_siteId_and_date", (q) =>
          q.eq("siteId", siteId).gte("date", range.from).lte("date", range.to)
        )
    : ctx.db
        .query("serviceOrders")
        .withIndex("by_customerId_and_date", (q) =>
          q.eq("customerId", customer._id).gte("date", range.from).lte("date", range.to)
        );
  // O local pode ter sido de outro cliente: as visitas daquele tempo não são deste.
  return (await orders.order(direction).take(SEARCHED_ORDERS)).filter((order) =>
    inScope(scope, order)
  );
}

async function lastPlanVisit(
  ctx: QueryCtx,
  planId: Id<"maintenancePlans">
): Promise<Doc<"serviceOrders"> | null> {
  // Da mais nova para a mais antiga: a de agora costuma ainda estar agendada.
  const visits = await ctx.db
    .query("serviceOrders")
    .withIndex("by_planId_and_competence", (q) => q.eq("planId", planId))
    .order("desc")
    .take(24);
  return visits.find((visit) => visit.status === "completed") ?? null;
}

/** Quando cada equipamento do plano foi conferido pela última vez. */
async function checkedInPlan(
  ctx: QueryCtx,
  planId: Id<"maintenancePlans">
): Promise<{ at: number | null; ids: Set<Id<"maintenancePlanEquipment">> }> {
  const visit = await lastPlanVisit(ctx, planId);
  const checks = visit ? await loadEquipmentChecks(ctx, visit._id) : [];
  return {
    at: visit?.date ?? null,
    ids: new Set(
      checks.filter((check) => check.results.length > 0).map((check) => check.equipmentId)
    ),
  };
}

/** As máquinas dos planos em vigor e as que a RLP instalou no local. */
export async function scopeEquipment(ctx: QueryCtx, scope: Scope): Promise<CustomerEquipment> {
  const plans = (await scopePlans(ctx, scope)).filter((plan) => plan.active);
  const planById = new Map(plans.map((plan) => [plan._id, plan]));
  const checkedByPlan = new Map<Id<"maintenancePlans">, Awaited<ReturnType<typeof checkedInPlan>>>();
  for (const plan of plans) checkedByPlan.set(plan._id, await checkedInPlan(ctx, plan._id));
  const lastCheck = (planId: Id<"maintenancePlans">, itemId: Id<"maintenancePlanEquipment">) => {
    const checked = checkedByPlan.get(planId);
    return checked?.ids.has(itemId) ? checked.at : null;
  };

  const items: CustomerEquipment["items"] = [];
  const sites = scope.site ? [scope.site] : await sitesOfCustomer(ctx, scope.customer._id);
  const chooseSite = sites.length > SITES_AT_ONCE;
  if (!chooseSite) {
    for (const site of sites) {
      for (const item of await siteEquipment(ctx, site._id)) {
        const { planId, planEquipmentId, projectEquipmentId } = item;
        // Plano encerrado ou de quem era o cliente do local antes.
        if (planId && !planById.has(planId)) continue;
        const key = planEquipmentId ?? projectEquipmentId;
        if (!key) continue;
        items.push({
          key,
          tag: item.tag,
          description: item.description,
          environment: item.environment,
          capacity: item.capacity,
          place: site.name,
          installedAt: item.installedAt,
          lastCheckedAt: planId && planEquipmentId ? lastCheck(planId, planEquipmentId) : null,
        });
      }
    }
  }
  for (const plan of plans) {
    if (plan.siteId) continue;
    for (const item of await listPlanEquipment(ctx, plan._id)) {
      if (!item.active) continue;
      items.push({
        key: item._id,
        tag: item.tag,
        description: item.description,
        environment: item.environment,
        capacity: item.capacity,
        place: plan.name,
        installedAt: null,
        lastCheckedAt: lastCheck(plan._id, item._id),
      });
    }
  }
  return { chooseSite, items };
}

export async function openCustomerEquipment(
  ctx: QueryCtx,
  input: { token: string; siteId?: string }
): Promise<CustomerEquipment | null> {
  const scope = await openScope(ctx, input);
  return scope && (await scopeEquipment(ctx, scope));
}

/** Os orçamentos de reparo que já foram enviados. Sem local, só no link do cliente inteiro. */
async function pageQuotes(ctx: QueryCtx, scope: Scope): Promise<CustomerPage["quotes"]> {
  const { customer, siteId } = scope;
  const sent = await sentQuotesOfCustomer(ctx, customer._id);
  const rows: CustomerPage["quotes"] = [];
  for (const quote of sent.filter((row) => siteId === null || row.siteId === siteId)) {
    if (rows.length >= SHOWN_QUOTES) break;
    const site = quote.siteId ? await ctx.db.get("maintenanceSites", quote.siteId) : null;
    rows.push({
      number: quote.number,
      problem: quote.problem,
      place: site?.name ?? null,
      totalCents: quote.totalCents,
      sentAt: quote.sentAt,
      validUntil: quote.validUntil,
      approved: quote.approved,
      token: quote.token,
    });
  }
  return rows;
}

async function pageRequests(
  ctx: QueryCtx,
  scope: Scope
): Promise<CustomerPage["requests"]> {
  const requests = await ctx.db
    .query("customerRequests")
    .withIndex("by_customerId_and_createdAt", (q) => q.eq("customerId", scope.customer._id))
    .order("desc")
    .take(SEARCHED_REQUESTS);
  const rows: CustomerPage["requests"] = [];
  for (const request of requests.filter((row) => inScope(scope, row)).slice(0, SHOWN_REQUESTS)) {
    const order = request.serviceOrderId
      ? await ctx.db.get("serviceOrders", request.serviceOrderId)
      : null;
    rows.push({
      _id: request._id,
      text: request.text,
      equipmentLabel: request.equipmentLabel ?? null,
      createdAt: request.createdAt,
      progress: requestStep(request, order),
      visitDate: order && order.status !== "canceled" ? order.date : null,
      reply: request.reply ?? null,
    });
  }
  return rows;
}

function requestStep(
  request: Doc<"customerRequests">,
  order: Doc<"serviceOrders"> | null
): Infer<typeof requestProgress> {
  if (request.status === "closed") return "closed";
  switch (order?.status) {
    case "scheduled":
      return "scheduled";
    case "in_progress":
      return "in_progress";
    case "completed":
      return "done";
    case "canceled":
    case undefined:
      return "received";
  }
}

export async function openCustomerPage(
  ctx: QueryCtx,
  input: { token: string; siteId?: string }
): Promise<CustomerPage | null> {
  const scope = await openScope(ctx, input);
  if (!scope) return null;
  const { link, customer } = scope;
  const now = Date.now();
  const today = startOfDay(now);

  const plans = await scopePlans(ctx, scope);
  const planNames = new Map(plans.map((plan) => [plan._id, plan.name]));
  const placeOf = (order: Doc<"serviceOrders">) =>
    order.siteName ?? (order.planId && planNames.get(order.planId)) ?? order.address ?? null;

  const past = await scopeOrders(ctx, scope, { from: 0, to: now }, "desc");
  const next = await scopeOrders(ctx, scope, { from: today, to: now + UPCOMING_MS }, "asc");

  const names: UserNames = new Map();
  const visits: CustomerPage["visits"] = [];
  for (const order of past) {
    if (order.status !== "completed" || visits.length >= SHOWN_VISITS) continue;
    const imported = isImported(order);
    visits.push({
      _id: order._id,
      number: order.number,
      type: order.type,
      date: order.date,
      place: placeOf(order),
      technicianName: await technicianNameOf(ctx, names, order),
      outcome: order.outcome ?? null,
      pendingNote: order.pendingOpen && !imported ? (order.pendingNote ?? null) : null,
      hasReport: !imported,
    });
  }

  const planRows: CustomerPage["plans"] = [];
  for (const plan of plans) {
    const equipment = await listPlanEquipment(ctx, plan._id);
    planRows.push({
      _id: plan._id,
      name: plan.name,
      address: plan.address ?? null,
      startCompetence: plan.startCompetence,
      endCompetence: plan.endCompetence,
      responsibleName: plan.responsibleName,
      active: plan.active,
      equipmentCount: equipment.filter((item) => item.active).length,
      lastVisitAt: (await lastPlanVisit(ctx, plan._id))?.date ?? null,
    });
  }

  return {
    customerName: customer.name,
    expiresAt: link.expiresAt,
    sites: (link.siteId && scope.site
      ? [scope.site]
      : await sitesOfCustomer(ctx, customer._id)
    ).map(toSiteOption),
    inProgress: past.some((order) => order.status === "in_progress" && order.date >= today),
    upcoming: next
      .filter((order) => order.status === "scheduled")
      .slice(0, SHOWN_UPCOMING)
      .map((order) => ({
        number: order.number,
        type: order.type,
        date: order.date,
        fixedTime: hasFixedTime(order),
        place: placeOf(order),
      })),
    visits,
    plans: planRows,
    quotes: await pageQuotes(ctx, scope),
    requests: await pageRequests(ctx, scope),
  };
}

/** O relatório de uma visita concluída do cliente deste link; `null` para qualquer outra. */
export async function openCustomerVisit(
  ctx: QueryCtx,
  input: { token: string; orderId: string }
): Promise<Infer<typeof customerReportValidator> | null> {
  const scope = await openScope(ctx, { token: input.token });
  const orderId = ctx.db.normalizeId("serviceOrders", input.orderId);
  const order = orderId && (await ctx.db.get("serviceOrders", orderId));
  if (!scope || !order || !inScope(scope, order) || order.status !== "completed") return null;
  if (isImported(order)) return null;
  return await toCustomerReport(ctx, order);
}

/** Do plano de PMOC, só o que vai no relatório impresso. */
export const customerPlanValidator = v.object({
  name: v.string(),
  address: nullable.text,
  customerName: v.string(),
  customerTaxId: nullable.text,
  responsibleName: v.string(),
  responsibleRegistry: v.string(),
  responsibleArt: nullable.text,
  startCompetence: v.string(),
  endCompetence: v.string(),
  activities: v.array(pmocActivity),
  notes: nullable.text,
  equipment: v.array(
    v.object({
      _id: v.id("maintenancePlanEquipment"),
      tag: v.string(),
      description: v.string(),
      environment: nullable.text,
      capacity: nullable.text,
      active: v.boolean(),
    })
  ),
});

export const customerPlanVisitValidator = v.object({
  order: v.object({
    _id: v.id("serviceOrders"),
    number: v.number(),
    date: v.number(),
    competence: nullable.text,
    technicianName: nullable.text,
    pendingNote: nullable.text,
  }),
  checks: v.array(equipmentCheckValidator.omit("photos")),
});

async function loadCustomerPlan(ctx: QueryCtx, input: { token: string; planId: string }) {
  const scope = await openScope(ctx, { token: input.token });
  const planId = ctx.db.normalizeId("maintenancePlans", input.planId);
  const plan = planId && (await ctx.db.get("maintenancePlans", planId));
  if (!scope || !plan || !inScope(scope, plan)) return null;
  return { plan, customer: scope.customer };
}

export async function openCustomerPlan(
  ctx: QueryCtx,
  input: { token: string; planId: string }
): Promise<Infer<typeof customerPlanValidator> | null> {
  const loaded = await loadCustomerPlan(ctx, input);
  if (!loaded) return null;
  const { plan, customer } = loaded;
  // O CNPJ é público e o Anexo I o pede; o CPF de uma pessoa não sai num link.
  const isCompany = customer.taxId?.replace(/\W/g, "").length === 14;
  return {
    name: plan.name,
    address: plan.address ?? null,
    customerName: customer.name,
    customerTaxId: isCompany ? (customer.taxId ?? null) : null,
    responsibleName: plan.responsibleName,
    responsibleRegistry: plan.responsibleRegistry,
    responsibleArt: plan.responsibleArt ?? null,
    startCompetence: plan.startCompetence,
    endCompetence: plan.endCompetence,
    activities: plan.activities,
    notes: plan.notes ?? null,
    equipment: (await listPlanEquipment(ctx, plan._id)).map(
      ({ projectEquipmentId: _projectEquipmentId, ...item }) => item
    ),
  };
}

export async function customerPlanVisits(
  ctx: QueryCtx,
  input: { token: string; planId: string; from: string; to: string }
): Promise<Infer<typeof customerPlanVisitValidator>[]> {
  const loaded = await loadCustomerPlan(ctx, input);
  if (!loaded) return [];
  const { from, to } = input;
  const visits = await planReport(ctx, { planId: loaded.plan._id, from, to });
  return visits.map(({ order, checks }) => ({
    order: {
      _id: order._id,
      number: order.number,
      date: order.date,
      competence: order.competence,
      technicianName: order.technicianName,
      pendingNote: order.pendingNote,
    },
    checks,
  }));
}
