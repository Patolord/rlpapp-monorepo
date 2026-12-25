import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { packable, packedArg, packedOr } from "./lib/packedResult";
import { ordensMutation, ordensQuery } from "./lib/rbac";
import {
  attentionValidator,
  maintenanceAttention,
  notifyMaintenanceWeeklyCheck,
} from "./model/serviceOrders/attention";
import {
  closeRoutine,
  createRoutines,
  listRoutines,
  routineRowValidator,
  updateRoutine,
} from "./model/serviceOrders/routines";
import { maintenanceFrequency } from "./schema/serviceOrders";

// Rotinas de preventiva e o que a manutenção tem a resolver.

const routineFields = {
  siteId: v.optional(v.id("maintenanceSites")),
  name: v.optional(v.string()),
  address: v.optional(v.string()),
  notes: v.optional(v.string()),
  frequency: maintenanceFrequency,
  technicianId: v.optional(v.id("users")),
  startCompetence: v.string(),
  endCompetence: v.optional(v.string()),
};

export const list = ordensQuery({
  args: packedArg,
  returns: packable(v.array(routineRowValidator)),
  handler: async (ctx, { packed }) => packedOr(packed, await listRoutines(ctx)),
});

/** Visitas atrasadas, próximas visitas sem técnico e contratos a renovar. */
export const attention = ordensQuery({
  args: packedArg,
  returns: packable(attentionValidator),
  handler: async (ctx, { packed }) =>
    packedOr(packed, await maintenanceAttention(ctx, Date.now())),
});

/** Cria a rotina de um ou mais clientes, uma por local. Sem `visitDay`, espalha pelo mês. Devolve quantas criou. */
export const create = ordensMutation({
  args: {
    customerIds: v.array(v.id("customers")),
    visitDay: v.optional(v.number()),
    ...routineFields,
  },
  returns: v.number(),
  handler: async (ctx, args) => await createRoutines(ctx, ctx.user, args),
});

export const update = ordensMutation({
  args: { routineId: v.id("maintenanceRoutines"), visitDay: v.number(), ...routineFields },
  returns: v.null(),
  handler: async (ctx, { routineId, ...input }) => {
    await updateRoutine(ctx, ctx.user, routineId, input);
    return null;
  },
});

export const close = ordensMutation({
  args: { routineId: v.id("maintenanceRoutines") },
  returns: v.null(),
  handler: async (ctx, { routineId }) => {
    await closeRoutine(ctx, ctx.user, routineId);
    return null;
  },
});

/** Cron de segunda de manhã: o que há a resolver vira aviso (N27). */
export const weeklyCheck = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => await notifyMaintenanceWeeklyCheck(ctx, Date.now()),
});
