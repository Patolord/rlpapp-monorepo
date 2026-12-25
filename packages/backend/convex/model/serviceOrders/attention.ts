import { v, type Infer } from "convex/values";
import { addMonths } from "@rlpapp/shared/manutencao/pmoc";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { activeUsersWithPermission, notify, plural } from "../notifications/notify";
import { listTechnicians } from "./office";
import { orderRowValidator, toOrderRows } from "./orders";
import { competenceOf, startOfDay } from "./recurringVisits";

// O que a manutenção tem a resolver: visitas que passaram do dia, visitas
// próximas sem técnico e contratos que acabaram ou estão acabando.

const LIST_LIMIT = 100;
const MAX_AGREEMENTS = 500;
const UNASSIGNED_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export const attentionValidator = v.object({
  late: v.array(orderRowValidator),
  unassigned: v.array(orderRowValidator),
  renewals: v.array(
    v.object({
      // Preenchido quando é um plano de PMOC; senão é uma rotina de preventiva.
      planId: v.union(v.id("maintenancePlans"), v.null()),
      routineId: v.union(v.id("maintenanceRoutines"), v.null()),
      customerName: v.string(),
      siteName: v.union(v.string(), v.null()),
      name: v.union(v.string(), v.null()),
      endCompetence: v.string(),
      expired: v.boolean(),
    })
  ),
});
type Attention = Infer<typeof attentionValidator>;

/** Visitas agendadas de um técnico (ou sem técnico) antes de `before`. */
async function scheduledBefore(
  ctx: QueryCtx,
  technicianId: Id<"users"> | undefined,
  before: number
): Promise<Doc<"serviceOrders">[]> {
  return await ctx.db
    .query("serviceOrders")
    .withIndex("by_technicianId_and_status_and_date", (q) =>
      q.eq("technicianId", technicianId).eq("status", "scheduled").lt("date", before)
    )
    .take(LIST_LIMIT);
}

async function renewals(ctx: QueryCtx, now: number): Promise<Attention["renewals"]> {
  const current = competenceOf(now);
  const plans = await ctx.db
    .query("maintenancePlans")
    .withIndex("by_active", (q) => q.eq("active", true))
    .take(MAX_AGREEMENTS);
  const routines = await ctx.db
    .query("maintenanceRoutines")
    .withIndex("by_active", (q) => q.eq("active", true))
    .take(MAX_AGREEMENTS);
  const found: Attention["renewals"] = [];
  const add = async (
    agreement: Doc<"maintenancePlans"> | Doc<"maintenanceRoutines">,
    link: Pick<Attention["renewals"][number], "planId" | "routineId">
  ) => {
    const { endCompetence } = agreement;
    if (!endCompetence || endCompetence > addMonths(current, 1)) return;
    const customer = await ctx.db.get("customers", agreement.customerId);
    const site = agreement.siteId ? await ctx.db.get("maintenanceSites", agreement.siteId) : null;
    found.push({
      ...link,
      siteName: site?.name ?? null,
      customerName: customer?.name ?? "Cliente removido",
      name: agreement.name ?? null,
      endCompetence,
      expired: endCompetence < current,
    });
  };
  for (const plan of plans) await add(plan, { planId: plan._id, routineId: null });
  for (const routine of routines) await add(routine, { planId: null, routineId: routine._id });
  return found.sort((a, b) => a.endCompetence.localeCompare(b.endCompetence));
}

export async function maintenanceAttention(ctx: QueryCtx, now: number): Promise<Attention> {
  const today = startOfDay(now);
  const unassigned = await scheduledBefore(ctx, undefined, today + UNASSIGNED_DAYS * DAY_MS);
  const late = unassigned.filter((order) => order.date < today);
  for (const technician of await listTechnicians(ctx)) {
    late.push(...(await scheduledBefore(ctx, technician._id, today)));
  }
  late.sort((a, b) => a.date - b.date);
  return {
    late: await toOrderRows(ctx, late),
    unassigned: await toOrderRows(
      ctx,
      unassigned.filter((order) => order.date >= today)
    ),
    renewals: await renewals(ctx, now),
  };
}

/** Aviso de segunda de manhã para quem gerencia as OS. Devolve quantos receberam. */
export async function notifyMaintenanceWeeklyCheck(
  ctx: MutationCtx,
  now: number
): Promise<number> {
  const { late, unassigned, renewals: ending } = await maintenanceAttention(ctx, now);
  const queues = [
    { queue: "atrasadas", count: late.length, label: ["visita atrasada", "visitas atrasadas"] },
    {
      queue: "sem-tecnico",
      count: unassigned.length,
      label: ["visita sem técnico", "visitas sem técnico"],
    },
    {
      queue: "renovar",
      count: ending.length,
      label: ["contrato a renovar", "contratos a renovar"],
    },
  ].filter(({ count }) => count > 0);
  if (queues.length === 0) return 0;
  return await notify(ctx, await activeUsersWithPermission(ctx, "ordens.write"), {
    kind: "N27",
    category: "ordens_servico",
    title: "Conferência da manutenção",
    body: `${queues.map(({ count, label }) => plural(count, label[0], label[1])).join(", ")}.`,
    target: "preventivas",
    params: { fila: queues[0].queue },
  });
}
