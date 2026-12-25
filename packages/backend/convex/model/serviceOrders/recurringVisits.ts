import { addMonths } from "@rlpapp/shared/manutencao/pmoc";
import { routineDue, visitDate } from "@rlpapp/shared/manutencao/routines";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { notifyAssigned, notifyCanceled, notifyScheduled } from "./notices";
import { loadOrder, nextOrderNumber } from "./orders";

// Visitas que se agendam sozinhas: cada plano de PMOC e cada rotina de
// preventiva em vigor mantém agendadas a do mês corrente e a do mês seguinte. A
// rotina diária repete a conta, que não duplica visita.

/** São Paulo é UTC-3 o ano todo (sem horário de verão desde 2019). */
const SAO_PAULO_OFFSET_MS = 3 * 60 * 60 * 1000;
const AGREEMENT_LIMIT = 500;

/** O que gera as visitas. */
export type Agreement =
  | { kind: "plan"; doc: Doc<"maintenancePlans"> }
  | { kind: "routine"; doc: Doc<"maintenanceRoutines"> };

/** Motivo do cancelamento automático: a visita volta se a vigência for estendida. */
const OUT_OF_TERM_REASON = {
  plan: "Fora da vigência do plano de PMOC",
  routine: "Fora da rotina de preventiva",
};
const MISSED_REASON = "Não foi feita antes da visita seguinte";

/** Data em São Paulo ("2026-12-28"). */
export function dateOf(timestamp: number): string {
  return new Date(timestamp - SAO_PAULO_OFFSET_MS).toISOString().slice(0, 10);
}

export function competenceOf(timestamp: number): string {
  return dateOf(timestamp).slice(0, 7);
}

/** Meia-noite de São Paulo do dia de `timestamp`. */
export function startOfDay(timestamp: number): number {
  return Date.parse(`${dateOf(timestamp)}T00:00:00Z`) + SAO_PAULO_OFFSET_MS;
}

/** Hora da visita de uma competência: o dia útil do dia combinado, às 9h de São Paulo. */
export function visitTime(agreement: { visitDay: number }, competence: string): number {
  return Date.parse(`${visitDate(competence, agreement.visitDay)}T09:00:00Z`) + SAO_PAULO_OFFSET_MS;
}

function inForce({ kind, doc }: Agreement, competence: string): boolean {
  if (!doc.active) return false;
  if (kind === "routine") return routineDue(doc, competence);
  return competence >= doc.startCompetence && competence <= doc.endCompetence;
}

function description({ kind, doc }: Agreement): string | undefined {
  if (kind === "plan") return `PMOC · ${doc.name}`;
  return [doc.name, doc.notes].filter(Boolean).join("\n") || undefined;
}

/** As OS do plano ou da rotina, da mais nova para a mais antiga. */
async function ordersOf(
  ctx: QueryCtx,
  agreement: Agreement,
  limit: number,
  competence?: string
): Promise<Doc<"serviceOrders">[]> {
  const orders = ctx.db.query("serviceOrders");
  const found =
    agreement.kind === "plan"
      ? orders.withIndex("by_planId_and_competence", (q) => {
          const ofPlan = q.eq("planId", agreement.doc._id);
          return competence ? ofPlan.eq("competence", competence) : ofPlan;
        })
      : orders.withIndex("by_routineId_and_competence", (q) => {
          const ofRoutine = q.eq("routineId", agreement.doc._id);
          return competence ? ofRoutine.eq("competence", competence) : ofRoutine;
        });
  return await found.order("desc").take(limit);
}

/** Agenda a visita que falta em cada mês informado. Devolve as que criou, sem avisar. */
async function createMissingVisits(
  ctx: MutationCtx,
  agreement: Agreement,
  competences: string[],
  now: number
): Promise<Doc<"serviceOrders">[]> {
  const { kind, doc } = agreement;
  const created: Doc<"serviceOrders">[] = [];
  for (const competence of competences) {
    if (!inForce(agreement, competence)) continue;
    const agreed = visitTime(doc, competence);
    // Rotina criada depois do dia combinado começa na visita seguinte. No PMOC
    // todo mês conta: a deste fica para já.
    if (kind === "routine" && agreed < startOfDay(now)) continue;
    const existing = await ordersOf(ctx, agreement, 20, competence);
    // A que o escritório cancelou não volta sozinha; a que caiu por estar fora
    // da vigência volta quando ela é estendida.
    if (existing.some((order) => order.cancelReason !== OUT_OF_TERM_REASON[kind])) continue;
    const customer = await ctx.db.get("customers", doc.customerId);
    if (kind === "routine" && !customer?.active) continue;
    const site = doc.siteId ? await ctx.db.get("maintenanceSites", doc.siteId) : null;
    const scheduledFor = Math.max(agreed, now);
    const orderId = await ctx.db.insert("serviceOrders", {
      number: await nextOrderNumber(ctx),
      type: kind === "plan" ? "pmoc" : "preventive",
      status: "scheduled",
      customerId: doc.customerId,
      customerName: customer?.name ?? doc.name ?? "Cliente removido",
      siteId: site?._id,
      siteName: site?.name,
      address: doc.address,
      description: description(agreement),
      technicianId: doc.technicianId,
      scheduledFor,
      date: scheduledFor,
      pendingOpen: false,
      ...(kind === "plan" ? { planId: doc._id } : { routineId: doc._id }),
      competence,
      createdByUserId: doc.createdByUserId,
      createdAt: now,
      updatedAt: now,
    });
    created.push(await loadOrder(ctx, orderId));
  }
  return created;
}

/** Agenda as visitas que faltam deste mês e do próximo e avisa os técnicos. */
export async function ensureVisits(
  ctx: MutationCtx,
  agreements: Agreement[],
  now: number,
  actorId?: Id<"users">
): Promise<void> {
  const current = competenceOf(now);
  const created: Doc<"serviceOrders">[] = [];
  for (const agreement of agreements) {
    created.push(
      ...(await createMissingVisits(ctx, agreement, [current, addMonths(current, 1)], now))
    );
  }
  await notifyScheduled(ctx, created, actorId);
}

/** Visitas agendadas que ainda não começaram. */
async function scheduledVisits(
  ctx: MutationCtx,
  agreement: Agreement,
  limit = 50
): Promise<Doc<"serviceOrders">[]> {
  const orders = await ordersOf(ctx, agreement, limit);
  return orders.filter((order) => order.status === "scheduled");
}

async function cancelVisit(
  ctx: MutationCtx,
  order: Doc<"serviceOrders">,
  reason: string,
  now: number
): Promise<void> {
  await ctx.db.patch("serviceOrders", order._id, {
    status: "canceled",
    canceledAt: now,
    cancelReason: reason,
    updatedAt: now,
  });
}

export async function cancelVisits(
  ctx: MutationCtx,
  agreement: Agreement,
  reason: string,
  now: number,
  actorId?: Id<"users">,
  matches: (competence: string) => boolean = () => true
): Promise<void> {
  for (const order of await scheduledVisits(ctx, agreement)) {
    if (!order.competence || !matches(order.competence)) continue;
    await cancelVisit(ctx, order, reason, now);
    await notifyCanceled(ctx, order, reason, actorId);
  }
}

/**
 * Leva a mudança do plano ou da rotina às visitas já agendadas, sem mexer no
 * que o escritório remarcou ou redistribuiu à mão, e cancela as que saíram da
 * vigência.
 */
export async function moveVisits(
  ctx: MutationCtx,
  before: Agreement["doc"],
  after: Agreement,
  now: number,
  actorId?: Id<"users">
): Promise<void> {
  const { doc } = after;
  const site = doc.siteId ? await ctx.db.get("maintenanceSites", doc.siteId) : null;
  await cancelVisits(
    ctx,
    after,
    OUT_OF_TERM_REASON[after.kind],
    now,
    actorId,
    (competence) => !inForce(after, competence)
  );
  for (const order of await scheduledVisits(ctx, after)) {
    if (!order.competence) continue;
    const dayChanged =
      before.visitDay !== doc.visitDay &&
      order.scheduledFor === visitTime(before, order.competence);
    const scheduledFor = dayChanged
      ? Math.max(visitTime(doc, order.competence), now)
      : order.scheduledFor;
    const technicianId =
      order.technicianId === before.technicianId ? doc.technicianId : order.technicianId;
    await ctx.db.patch("serviceOrders", order._id, {
      technicianId,
      siteId: site?._id,
      siteName: site?.name,
      address: doc.address,
      description: description(after),
      scheduledFor,
      date: scheduledFor ?? order.date,
      updatedAt: now,
    });
    if (technicianId !== order.technicianId || scheduledFor !== order.scheduledFor) {
      await notifyAssigned(ctx, await loadOrder(ctx, order._id), actorId);
    }
  }
}

/**
 * No dia da visita de uma rotina, a anterior que ninguém fez sai da agenda do
 * técnico: fica cancelada, com o motivo, em vez de virar duas visitas iguais. A
 * que o escritório remarcou para depois continua.
 */
async function dropMissedVisit(
  ctx: MutationCtx,
  routine: Doc<"maintenanceRoutines">,
  now: number
): Promise<void> {
  const current = competenceOf(now);
  if (!routineDue(routine, current)) return;
  if (visitDate(current, routine.visitDay) !== dateOf(now)) return;
  const agreement: Agreement = { kind: "routine", doc: routine };
  // A do próximo mês, a deste e a anterior.
  for (const order of await scheduledVisits(ctx, agreement, 5)) {
    if (order.competence && order.competence < current && order.date < startOfDay(now)) {
      await cancelVisit(ctx, order, MISSED_REASON, now);
    }
  }
}

/** Rotina diária: agenda as visitas de todos os planos e rotinas em vigor. */
export async function ensureAllVisits(ctx: MutationCtx, now: number): Promise<void> {
  const plans = await ctx.db
    .query("maintenancePlans")
    .withIndex("by_active", (q) => q.eq("active", true))
    .take(AGREEMENT_LIMIT);
  const routines = await ctx.db
    .query("maintenanceRoutines")
    .withIndex("by_active", (q) => q.eq("active", true))
    .take(AGREEMENT_LIMIT);
  const current = competenceOf(now);
  const next = addMonths(current, 1);
  const created: Doc<"serviceOrders">[] = [];
  for (const doc of plans) {
    created.push(...(await createMissingVisits(ctx, { kind: "plan", doc }, [current, next], now)));
  }
  // São centenas de rotinas: só o mês que entra. O corrente já foi agendado, e
  // conferi-lo todo dia leria as visitas feitas, com assinaturas e respostas.
  for (const doc of routines) {
    created.push(...(await createMissingVisits(ctx, { kind: "routine", doc }, [next], now)));
  }
  await notifyScheduled(ctx, created);
  for (const routine of routines) await dropMissedVisit(ctx, routine, now);
}

/** Antes e depois do dia combinado em que uma visita avulsa ainda conta como a da rotina. */
export const EARLY_VISIT_MS = 10 * 24 * 60 * 60 * 1000;
const LATE_MS = 60 * 24 * 60 * 60 * 1000;

/**
 * A visita agendada que um técnico está fazendo ao abrir uma preventiva no
 * local: sem isso o cliente ficaria com a visita feita e outra em atraso. Vale
 * também a de um colega, porque a preventiva do mês foi feita. Com mais de uma
 * rotina possível no cliente (ou no local, se ele foi escolhido), não adivinha.
 */
export async function routineVisitAt(
  ctx: QueryCtx,
  customerId: Id<"customers">,
  technicianId: Id<"users">,
  at: number,
  siteId?: Id<"maintenanceSites">
): Promise<Doc<"serviceOrders"> | null> {
  const nearby = await ctx.db
    .query("serviceOrders")
    .withIndex("by_customerId_and_date", (q) =>
      q
        .eq("customerId", customerId)
        .gte("date", at - LATE_MS)
        .lt("date", at + EARLY_VISIT_MS)
    )
    .take(50);
  const open = nearby.filter(
    (order) =>
      order.routineId &&
      order.status === "scheduled" &&
      (!siteId || !order.siteId || order.siteId === siteId)
  );
  const mine = open.filter((order) => order.technicianId === technicianId);
  const candidates = mine.length > 0 ? mine : open;
  if (new Set(candidates.map((order) => order.routineId)).size !== 1) return null;
  const distance = (order: Doc<"serviceOrders">) => Math.abs(order.date - at);
  return candidates.reduce((best, order) => (distance(order) < distance(best) ? order : best));
}
