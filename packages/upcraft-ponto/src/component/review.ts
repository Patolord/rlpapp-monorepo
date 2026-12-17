/**
 * Tratamento do RH (API do componente): horários esquecidos informados, o dia
 * de uma pessoa, a inclusão de um horário e o papel de uma marcação. O app
 * confere a permissão do RH antes de chamar.
 */

import { v } from "convex/values";
import { query } from "./_generated/server";
import { actorValidator } from "./lib/effects";
import { pontoMutation } from "./lib/functions";
import {
  adjustPunch as applyPunchAdjustment,
  getPersonDay as readPersonDay,
  includeMissedPunch,
  listMonthMissedCounts,
  listPendingRequests,
  reviewMissedRequest,
} from "./model/timeClockReview";
import {
  monthMissedCountsValidator,
  pendingRequestValidator,
  personDayValidator,
} from "./model/timeClockValidators";
import { timeClockDeclarableRole } from "./validators";

/** Horários informados esperando o RH, com os esquecimentos do mês de cada pessoa. */
export const listPendingMissed = query({
  args: {},
  returns: v.array(pendingRequestValidator),
  handler: async (ctx) => await listPendingRequests(ctx),
});

/** Esquecimentos de cada pessoa no mês. */
export const getMonthMissedCounts = query({
  args: { year: v.number(), month: v.number() },
  returns: monthMissedCountsValidator,
  handler: async (ctx, args) => await listMonthMissedCounts(ctx, args),
});

/** O dia de uma pessoa lido, com o histórico do tratamento. */
export const getPersonDay = query({
  args: { userId: v.string(), date: v.string(), today: v.optional(v.string()) },
  returns: personDayValidator,
  handler: async (ctx, args) => await readPersonDay(ctx, args),
});

/** Aprova ou recusa um horário informado (`revision`: a que o RH viu). */
export const reviewMissed = pontoMutation({
  args: {
    actor: actorValidator,
    requestId: v.string(),
    revision: v.number(),
    approve: v.boolean(),
    note: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { actor, ...input }) => {
    await reviewMissedRequest(ctx, actor, input);
    return null;
  },
});

/** Inclui um horário que faltou (a pessoa não marcou nem informou). */
export const includeMissed = pontoMutation({
  args: {
    actor: actorValidator,
    userId: v.string(),
    date: v.string(),
    role: timeClockDeclarableRole,
    minute: v.number(),
    reason: v.string(),
  },
  returns: v.id("clockPunchRequests"),
  handler: async (ctx, { actor, ...input }) => await includeMissedPunch(ctx, actor, input),
});

/** Trata uma marcação: muda o papel, desconsidera ou volta à leitura automática. */
export const adjustPunch = pontoMutation({
  args: {
    actor: actorValidator,
    punchId: v.string(),
    action: v.union(v.literal("set_role"), v.literal("set_aside"), v.literal("clear")),
    role: v.optional(timeClockDeclarableRole),
    reason: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { actor, ...input }) => {
    await applyPunchAdjustment(ctx, actor, input);
    return null;
  },
});
