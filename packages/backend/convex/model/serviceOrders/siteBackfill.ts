import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { chooseSite, rememberVisit, resolveSite } from "./sites";

// Registros de antes dos locais. Roda por `migrations:linkMaintenanceSites`.

const PAGE_SIZE = 100;
const MAX_AGREEMENTS = 500;

export const siteLinksValidator = v.object({
  linked: v.number(),
  // Clientes que ganharam (ou ganhariam) o primeiro local nesta página.
  created: v.array(v.string()),
  // Planos, rotinas e OS em que alguém precisa escolher o local.
  unknown: v.array(v.string()),
  cursor: v.string(),
  isDone: v.boolean(),
});

type Linkable = Doc<"maintenancePlans"> | Doc<"maintenanceRoutines"> | Doc<"serviceOrders">;

export async function linkSitesPage(
  ctx: MutationCtx,
  { apply, cursor }: { apply: boolean; cursor: string | null }
): Promise<Infer<typeof siteLinksValidator>> {
  const created = new Map<Id<"customers">, string>();
  const unknown: string[] = [];
  let linked = 0;

  const siteFor = async (record: Linkable, label: string) => {
    if (record.siteId || !record.customerId) return null;
    const customer = await ctx.db.get("customers", record.customerId);
    if (!customer) return null;
    const choice = await chooseSite(ctx, customer, record.address);
    if (choice.kind === "unknown") {
      unknown.push(`${customer.name} · ${label}`);
      return null;
    }
    if (choice.kind === "first") created.set(customer._id, customer.name);
    linked += 1;
    if (!apply) return null;
    return await resolveSite(ctx, { _id: record.createdByUserId }, customer, {
      address: record.address,
    });
  };

  // Planos e rotinas são poucos e dão o endereço certo: vão antes das OS.
  if (cursor === null) {
    for (const plan of await ctx.db.query("maintenancePlans").take(MAX_AGREEMENTS)) {
      const site = await siteFor(plan, `PMOC ${plan.name}`);
      if (site) await ctx.db.patch("maintenancePlans", plan._id, { siteId: site._id });
    }
    for (const routine of await ctx.db.query("maintenanceRoutines").take(MAX_AGREEMENTS)) {
      const site = await siteFor(routine, "Preventiva");
      if (site) await ctx.db.patch("maintenanceRoutines", routine._id, { siteId: site._id });
    }
  }
  const page = await ctx.db
    .query("serviceOrders")
    .withIndex("by_number")
    .paginate({ cursor, numItems: PAGE_SIZE });
  for (const order of page.page) {
    const site = await siteFor(order, `OS ${order.number}`);
    if (!site) continue;
    await ctx.db.patch("serviceOrders", order._id, { siteId: site._id, siteName: site.name });
    if (order.status === "completed") await rememberVisit(ctx, site._id, order.date);
  }
  return {
    linked,
    created: [...created.values()],
    unknown,
    cursor: page.continueCursor,
    isDone: page.isDone,
  };
}
