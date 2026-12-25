import { v } from "convex/values";
import { packable, packedArg, packedOr } from "./lib/packedResult";
import { ordensMutation, ordensQuery } from "./lib/rbac";
import {
  handOverCandidates,
  handOverCandidateValidator,
  handOverProject,
  undoHandOver,
} from "./model/serviceOrders/handover";
import { getSite, siteDetailValidator } from "./model/serviceOrders/siteDetail";
import {
  createSite,
  listSites,
  setSiteActive,
  siteOptionValidator,
  siteRowValidator,
  sitesOfCustomer,
  toSiteOption,
  updateSite,
} from "./model/serviceOrders/sites";

// Locais: os prédios, lojas e andares que a manutenção visita.

const siteFields = {
  name: v.string(),
  address: v.optional(v.string()),
  // Orientações para o técnico: portaria, horário, com quem falar.
  notes: v.optional(v.string()),
};

export const list = ordensQuery({
  args: { archived: v.optional(v.boolean()), ...packedArg },
  returns: packable(v.array(siteRowValidator)),
  handler: async (ctx, { packed, archived }) =>
    packedOr(packed, await listSites(ctx, archived ?? false)),
});

/** Locais em uso de um cliente, para campos de escolha. */
export const listOptions = ordensQuery({
  args: { customerId: v.id("customers") },
  returns: v.array(siteOptionValidator),
  handler: async (ctx, args) => (await sitesOfCustomer(ctx, args.customerId)).map(toSiteOption),
});

export const get = ordensQuery({
  args: { siteId: v.id("maintenanceSites") },
  returns: v.union(siteDetailValidator, v.null()),
  handler: async (ctx, args) => await getSite(ctx, ctx.user, args.siteId),
});

export const create = ordensMutation({
  args: { customerId: v.id("customers"), ...siteFields },
  returns: v.id("maintenanceSites"),
  handler: async (ctx, args) => await createSite(ctx, ctx.user, args),
});

export const update = ordensMutation({
  args: { siteId: v.id("maintenanceSites"), ...siteFields },
  returns: v.null(),
  handler: async (ctx, { siteId, ...input }) => {
    await updateSite(ctx, ctx.user, siteId, input);
    return null;
  },
});

/** Arquiva ou restaura. Só arquiva quem não tem preventiva, PMOC nem visita agendada. */
export const setActive = ordensMutation({
  args: { siteId: v.id("maintenanceSites"), active: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await setSiteActive(ctx, ctx.user, args.siteId, args.active);
    return null;
  },
});

/** Obras concluídas, ou de clientes já em manutenção, sem local. Vazio para quem não vê obras. */
export const projectsToReview = ordensQuery({
  args: {},
  returns: v.array(handOverCandidateValidator),
  handler: async (ctx) => await handOverCandidates(ctx, ctx.user),
});

/** Entrega a obra para a manutenção. Exige também `obras.write`. */
export const handOver = ordensMutation({
  args: {
    projectId: v.id("projects"),
    customerId: v.id("customers"),
    siteId: v.optional(v.id("maintenanceSites")),
    name: v.optional(v.string()),
    address: v.optional(v.string()),
  },
  returns: v.id("maintenanceSites"),
  handler: async (ctx, args) => await handOverProject(ctx, ctx.user, args),
});

/** Desfaz a ligação da obra com o local, que continua existindo. Exige também `obras.write`. */
export const releaseProject = ordensMutation({
  args: { projectId: v.id("projects") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await undoHandOver(ctx, ctx.user, args.projectId);
    return null;
  },
});
