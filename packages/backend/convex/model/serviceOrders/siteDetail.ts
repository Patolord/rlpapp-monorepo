import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { hasPermission } from "../../lib/rbac";
import { maintenanceFrequency } from "../../schema/serviceOrders";
import { orderRowValidator, toOrderRows, userName, type UserNames } from "./orders";
import { projectsAt, siteEquipment, siteEquipmentValidator } from "./siteEquipment";
import { plansAt, routinesAt, siteRowValidator, toSiteRow } from "./sites";

// A página de um local: o que está contratado lá, as máquinas e as visitas.

const SHOWN_ORDERS = 50;

export const siteDetailValidator = v.object({
  ...siteRowValidator.fields,
  // Obras que entregaram o local; vazio para quem não vê obras.
  projects: v.array(
    v.object({ _id: v.id("projects"), name: v.string(), slug: v.union(v.string(), v.null()) })
  ),
  routines: v.array(
    v.object({
      _id: v.id("maintenanceRoutines"),
      name: v.union(v.string(), v.null()),
      frequency: maintenanceFrequency,
      visitDay: v.number(),
      technicianName: v.union(v.string(), v.null()),
      endCompetence: v.union(v.string(), v.null()),
    })
  ),
  plans: v.array(
    v.object({ _id: v.id("maintenancePlans"), name: v.string(), endCompetence: v.string() })
  ),
  equipment: v.array(siteEquipmentValidator),
  // Da mais nova para a mais antiga, com as agendadas.
  orders: v.array(orderRowValidator),
});

export async function getSite(
  ctx: QueryCtx,
  user: Doc<"users">,
  siteId: Id<"maintenanceSites">
): Promise<Infer<typeof siteDetailValidator> | null> {
  const site = await ctx.db.get("maintenanceSites", siteId);
  if (!site) return null;
  const customer = await ctx.db.get("customers", site.customerId);
  const routines = await routinesAt(ctx, siteId);
  const plans = await plansAt(ctx, siteId);
  const projects = hasPermission(user, "obras.read") ? await projectsAt(ctx, siteId) : [];
  const orders = await ctx.db
    .query("serviceOrders")
    .withIndex("by_siteId_and_date", (q) => q.eq("siteId", siteId))
    .order("desc")
    .take(SHOWN_ORDERS);
  const names: UserNames = new Map();
  const routineRows = [];
  for (const routine of routines) {
    routineRows.push({
      _id: routine._id,
      name: routine.name ?? null,
      frequency: routine.frequency,
      visitDay: routine.visitDay,
      technicianName: routine.technicianId
        ? await userName(ctx, names, routine.technicianId)
        : null,
      endCompetence: routine.endCompetence ?? null,
    });
  }
  return {
    ...toSiteRow(site, customer?.name ?? "Cliente removido", {
      hasRoutine: routines.length > 0,
      hasPlan: plans.length > 0,
    }),
    projects: projects.map(({ _id, name, slug }) => ({ _id, name, slug: slug ?? null })),
    routines: routineRows,
    plans: plans.map(({ _id, name, endCompetence }) => ({ _id, name, endCompetence })),
    equipment: await siteEquipment(ctx, siteId),
    orders: await toOrderRows(ctx, orders),
  };
}
