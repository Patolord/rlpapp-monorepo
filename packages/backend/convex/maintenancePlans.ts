import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { ordensMutation, ordensQuery } from "./lib/rbac";
import { ensureAllVisits } from "./model/serviceOrders/recurringVisits";
import {
  closePlan,
  createPlan,
  getPlan,
  listPlans,
  planDetailValidator,
  planReport,
  planReportVisitValidator,
  planRowValidator,
  saveEquipment,
  updatePlan,
} from "./model/serviceOrders/plans";
import {
  addInstalledToPlan,
  installedOutsidePlans,
  siteEquipmentValidator,
} from "./model/serviceOrders/siteEquipment";
import { pmocActivity } from "./schema/serviceOrders";

// Planos de PMOC (Plano de Manutenção, Operação e Controle).

const planFields = {
  siteId: v.optional(v.id("maintenanceSites")),
  name: v.string(),
  address: v.optional(v.string()),
  startCompetence: v.string(),
  endCompetence: v.string(),
  visitDay: v.number(),
  technicianId: v.optional(v.id("users")),
  responsibleName: v.string(),
  responsibleRegistry: v.string(),
  responsibleArt: v.optional(v.string()),
  activities: v.array(pmocActivity),
  notes: v.optional(v.string()),
};

export const list = ordensQuery({
  args: {},
  returns: v.array(planRowValidator),
  handler: async (ctx) => await listPlans(ctx),
});

export const get = ordensQuery({
  args: { planId: v.id("maintenancePlans") },
  returns: v.union(planDetailValidator, v.null()),
  handler: async (ctx, args) => await getPlan(ctx, args.planId),
});

/** Visitas concluídas do período (competências "2026-12", até 12 meses). */
export const report = ordensQuery({
  args: { planId: v.id("maintenancePlans"), from: v.string(), to: v.string() },
  returns: v.array(planReportVisitValidator),
  handler: async (ctx, args) => await planReport(ctx, args),
});

export const create = ordensMutation({
  args: { customerId: v.id("customers"), ...planFields },
  returns: v.id("maintenancePlans"),
  handler: async (ctx, args) => await createPlan(ctx, ctx.user, args),
});

export const update = ordensMutation({
  args: { planId: v.id("maintenancePlans"), ...planFields },
  returns: v.null(),
  handler: async (ctx, { planId, ...input }) => {
    await updatePlan(ctx, ctx.user, planId, input);
    return null;
  },
});

export const close = ordensMutation({
  args: { planId: v.id("maintenancePlans") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await closePlan(ctx, ctx.user, args.planId);
    return null;
  },
});

export const saveEquipmentItem = ordensMutation({
  args: {
    planId: v.id("maintenancePlans"),
    equipmentId: v.optional(v.id("maintenancePlanEquipment")),
    tag: v.string(),
    description: v.string(),
    environment: v.optional(v.string()),
    capacity: v.optional(v.string()),
    active: v.boolean(),
  },
  returns: v.id("maintenancePlanEquipment"),
  handler: async (ctx, args) => await saveEquipment(ctx, ctx.user, args),
});

/** Máquinas que a obra instalou no local do plano e que ainda não estão em nenhum PMOC. */
export const installedEquipment = ordensQuery({
  args: { planId: v.id("maintenancePlans") },
  returns: v.array(siteEquipmentValidator),
  handler: async (ctx, args) => await installedOutsidePlans(ctx, args.planId),
});

/** Põe no plano máquinas instaladas pela obra. Devolve quantas entraram. */
export const addInstalledEquipment = ordensMutation({
  args: {
    planId: v.id("maintenancePlans"),
    projectEquipmentIds: v.array(v.id("projectEquipment")),
  },
  returns: v.number(),
  handler: async (ctx, args) => await addInstalledToPlan(ctx, ctx.user, args),
});

/** Rotina diária: agenda as visitas de PMOC e de preventiva deste mês e do próximo. */
export const ensureVisits = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await ensureAllVisits(ctx, Date.now());
    return null;
  },
});
