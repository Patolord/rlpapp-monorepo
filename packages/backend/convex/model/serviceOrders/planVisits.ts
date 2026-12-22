import { addMonths } from "@rlpapp/shared/manutencao/pmoc";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { notifyAssigned, notifyCanceled } from "./notices";
import { loadOrder, nextOrderNumber } from "./orders";

// Visitas de PMOC: cada plano em vigor mantém agendadas a do mês corrente e a
// do mês seguinte. A rotina diária repete a conta, que não duplica visita.

/** São Paulo é UTC-3 o ano todo (sem horário de verão desde 2019). */
const SAO_PAULO_OFFSET_MS = 3 * 60 * 60 * 1000;
const PLAN_LIMIT = 500;
const OUT_OF_TERM_REASON = "Fora da vigência do plano de PMOC";

export function competenceOf(timestamp: number): string {
  return new Date(timestamp - SAO_PAULO_OFFSET_MS).toISOString().slice(0, 7);
}

/** Data da visita de uma competência: o dia combinado, às 9h de São Paulo. */
export function visitTime(plan: Pick<Doc<"maintenancePlans">, "visitDay">, competence: string): number {
  const [year, month] = competence.split("-").map(Number);
  return Date.UTC(year, month - 1, plan.visitDay, 9) + SAO_PAULO_OFFSET_MS;
}

function inForce(plan: Doc<"maintenancePlans">, competence: string): boolean {
  return plan.active && competence >= plan.startCompetence && competence <= plan.endCompetence;
}

/** Agenda as visitas que faltam deste mês e do próximo. Devolve quantas criou. */
export async function ensurePlanVisits(
  ctx: MutationCtx,
  plan: Doc<"maintenancePlans">,
  now: number,
  actorId?: Id<"users">
): Promise<number> {
  const current = competenceOf(now);
  let created = 0;
  for (const competence of [current, addMonths(current, 1)]) {
    if (!inForce(plan, competence)) continue;
    const existing = await ctx.db
      .query("serviceOrders")
      .withIndex("by_planId_and_competence", (q) =>
        q.eq("planId", plan._id).eq("competence", competence)
      )
      .take(20);
    // A que o escritório cancelou não volta sozinha; a que caiu por estar fora
    // da vigência volta quando o plano é estendido.
    if (existing.some((order) => order.cancelReason !== OUT_OF_TERM_REASON)) continue;
    const customer = await ctx.db.get("customers", plan.customerId);
    // Plano criado depois do dia combinado: a visita deste mês fica para já.
    const scheduledFor = Math.max(visitTime(plan, competence), now);
    const orderId = await ctx.db.insert("serviceOrders", {
      number: await nextOrderNumber(ctx),
      type: "pmoc",
      status: "scheduled",
      customerId: plan.customerId,
      customerName: customer?.name ?? plan.name,
      address: plan.address,
      description: `PMOC · ${plan.name}`,
      technicianId: plan.technicianId,
      scheduledFor,
      date: scheduledFor,
      pendingOpen: false,
      planId: plan._id,
      competence,
      createdByUserId: plan.createdByUserId,
      createdAt: now,
      updatedAt: now,
    });
    await notifyAssigned(ctx, await loadOrder(ctx, orderId), actorId);
    created += 1;
  }
  return created;
}

/** Visitas agendadas que ainda não começaram. */
async function scheduledVisits(
  ctx: MutationCtx,
  planId: Id<"maintenancePlans">
): Promise<Doc<"serviceOrders">[]> {
  const orders = await ctx.db
    .query("serviceOrders")
    .withIndex("by_planId_and_competence", (q) => q.eq("planId", planId))
    .order("desc")
    .take(50);
  return orders.filter((order) => order.status === "scheduled");
}

export async function cancelPlanVisits(
  ctx: MutationCtx,
  planId: Id<"maintenancePlans">,
  matches: (competence: string) => boolean,
  reason: string,
  now: number,
  actorId?: Id<"users">
): Promise<void> {
  for (const order of await scheduledVisits(ctx, planId)) {
    if (!order.competence || !matches(order.competence)) continue;
    await ctx.db.patch("serviceOrders", order._id, {
      status: "canceled",
      canceledAt: now,
      cancelReason: reason,
      updatedAt: now,
    });
    await notifyCanceled(ctx, order, reason, actorId);
  }
}

/**
 * Leva a mudança do plano às visitas já agendadas, sem mexer no que o
 * escritório remarcou ou redistribuiu à mão, e cancela as que saíram da vigência.
 */
export async function movePlanVisits(
  ctx: MutationCtx,
  before: Doc<"maintenancePlans">,
  after: Doc<"maintenancePlans">,
  now: number,
  actorId?: Id<"users">
): Promise<void> {
  await cancelPlanVisits(
    ctx,
    after._id,
    (competence) => !inForce(after, competence),
    OUT_OF_TERM_REASON,
    now,
    actorId
  );
  for (const order of await scheduledVisits(ctx, after._id)) {
    if (!order.competence) continue;
    const dayChanged =
      before.visitDay !== after.visitDay &&
      order.scheduledFor === visitTime(before, order.competence);
    const scheduledFor = dayChanged
      ? Math.max(visitTime(after, order.competence), now)
      : order.scheduledFor;
    const technicianId =
      order.technicianId === before.technicianId ? after.technicianId : order.technicianId;
    await ctx.db.patch("serviceOrders", order._id, {
      technicianId,
      address: after.address,
      description: `PMOC · ${after.name}`,
      scheduledFor,
      date: scheduledFor ?? order.date,
      updatedAt: now,
    });
    if (technicianId !== order.technicianId || scheduledFor !== order.scheduledFor) {
      await notifyAssigned(ctx, await loadOrder(ctx, order._id), actorId);
    }
  }
}

/** Rotina diária: agenda as visitas de todos os planos em vigor. */
export async function ensureAllPlanVisits(ctx: MutationCtx, now: number): Promise<number> {
  const plans = await ctx.db
    .query("maintenancePlans")
    .withIndex("by_active", (q) => q.eq("active", true))
    .take(PLAN_LIMIT);
  let created = 0;
  for (const plan of plans) created += await ensurePlanVisits(ctx, plan, now);
  return created;
}
