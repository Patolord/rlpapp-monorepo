/**
 * Relógio do REP-P (Portaria MTP 671/2021, Anexo IX, itens 2 a 5; API do
 * componente): a conferência do relógio do servidor com a Hora Legal
 * Brasileira, que o app agenda (de hora em hora), e a situação para o RH.
 */

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalMutation, query } from "./_generated/server";
import {
  getServerTimeStatus,
  measureServerTime,
  recordServerTimeCheck,
} from "./model/timeClockHoraLegal";
import { serverTimeStatusValidator } from "./model/timeClockValidators";
import { withEffects } from "./lib/effects";
import { timeClockServerTimeSource, timeClockServerTimeStatus } from "./validators";

const readingFields = {
  checkedAt: v.number(),
  status: timeClockServerTimeStatus,
  source: v.optional(timeClockServerTimeSource),
  serverOffsetMs: v.optional(v.number()),
  uncertaintyMs: v.optional(v.number()),
  roundTripMs: v.optional(v.number()),
  error: v.optional(v.string()),
};

/** Mede a diferença do relógio do servidor e grava a conferência. */
export const check = action({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const reading = await measureServerTime();
    await ctx.runMutation(internal.horaLegal.record, reading);
    return null;
  },
});

export const record = internalMutation({
  args: readingFields,
  returns: v.null(),
  handler: async (ctx, args) => await recordServerTimeCheck(withEffects(ctx), args),
});

export const status = query({
  args: {},
  returns: serverTimeStatusValidator,
  handler: async (ctx) => await getServerTimeStatus(ctx),
});
