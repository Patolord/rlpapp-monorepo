import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { serviceOrderOutcome, serviceOrderType } from "../../schema/serviceOrders";
import { userName, type UserNames } from "./orders";
import { listPlanEquipment } from "./plans";
import { siteOptionValidator, sitesOfCustomer, toSiteOption } from "./sites";

// O cliente visto pelo técnico, antes do check-in: o que já foi feito lá, por
// qualquer técnico, o que ficou pendente e os equipamentos dos planos de PMOC.

const SEARCHED_ORDERS = 30;
const SHOWN_VISITS = 10;
const MAX_PLANS = 20;

const pastVisitValidator = v.object({
  _id: v.id("serviceOrders"),
  number: v.number(),
  type: serviceOrderType,
  date: v.number(),
  siteId: v.union(v.id("maintenanceSites"), v.null()),
  technicianName: v.union(v.string(), v.null()),
  // Só a OS do próprio técnico abre inteira; a de um colega fica no resumo.
  mine: v.boolean(),
  // Minutos entre o check-in e o check-out.
  minutes: v.union(v.number(), v.null()),
  outcome: v.union(serviceOrderOutcome, v.null()),
  pendingNote: v.union(v.string(), v.null()),
  pendingOpen: v.boolean(),
  report: v.union(v.string(), v.null()),
});

export const customerHistoryValidator = v.object({
  _id: v.id("customers"),
  name: v.string(),
  address: v.union(v.string(), v.null()),
  visits: v.array(pastVisitValidator),
  // Locais em uso, com o que o técnico precisa saber para entrar.
  sites: v.array(
    v.object({ ...siteOptionValidator.fields, notes: v.union(v.string(), v.null()) })
  ),
  units: v.array(
    v.object({
      _id: v.id("maintenancePlans"),
      siteId: v.union(v.id("maintenanceSites"), v.null()),
      name: v.string(),
      equipment: v.array(
        v.object({
          _id: v.id("maintenancePlanEquipment"),
          tag: v.string(),
          description: v.string(),
          environment: v.union(v.string(), v.null()),
        })
      ),
    })
  ),
});

function minutesAtCustomer(order: Doc<"serviceOrders">): number | null {
  if (!order.checkIn || !order.checkOut) return null;
  return Math.max(0, Math.round((order.checkOut.at - order.checkIn.at) / 60_000));
}

export async function customerHistory(
  ctx: QueryCtx,
  user: Doc<"users">,
  customerId: Id<"customers">
): Promise<Infer<typeof customerHistoryValidator> | null> {
  const customer = await ctx.db.get("customers", customerId);
  if (!customer) return null;
  const orders = await ctx.db
    .query("serviceOrders")
    .withIndex("by_customerId_and_date", (q) => q.eq("customerId", customerId))
    .order("desc")
    .take(SEARCHED_ORDERS);
  const names: UserNames = new Map();
  const visits: Infer<typeof pastVisitValidator>[] = [];
  for (const order of orders) {
    if (order.status !== "completed") continue;
    // A pendência aberta aparece mesmo quando é mais antiga que as últimas visitas.
    if (visits.length >= SHOWN_VISITS && !order.pendingOpen) continue;
    visits.push({
      _id: order._id,
      number: order.number,
      type: order.type,
      date: order.date,
      siteId: order.siteId ?? null,
      technicianName: order.technicianId ? await userName(ctx, names, order.technicianId) : null,
      mine: order.technicianId === user._id,
      minutes: minutesAtCustomer(order),
      outcome: order.outcome ?? null,
      pendingNote: order.pendingNote ?? null,
      pendingOpen: order.pendingOpen,
      report: order.report ?? null,
    });
  }
  const plans = await ctx.db
    .query("maintenancePlans")
    .withIndex("by_customerId", (q) => q.eq("customerId", customerId))
    .take(MAX_PLANS);
  const units: Infer<typeof customerHistoryValidator>["units"] = [];
  for (const plan of plans) {
    if (!plan.active) continue;
    const equipment = await listPlanEquipment(ctx, plan._id);
    units.push({
      _id: plan._id,
      siteId: plan.siteId ?? null,
      name: plan.name,
      equipment: equipment
        .filter((item) => item.active)
        .map(({ _id, tag, description, environment }) => ({ _id, tag, description, environment })),
    });
  }
  const sites = await sitesOfCustomer(ctx, customerId);
  return {
    _id: customer._id,
    name: customer.name,
    address: customer.address ?? null,
    visits,
    sites: sites.map((site) => ({ ...toSiteOption(site), notes: site.notes ?? null })),
    units,
  };
}
