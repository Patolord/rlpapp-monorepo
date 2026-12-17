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

const checkRowValidator = v.object({
  checkedAt: v.number(),
  status: timeClockServerTimeStatus,
  source: v.union(timeClockServerTimeSource, v.null()),
  /** Servidor menos Hora Legal (positivo: servidor adiantado). */
  serverOffsetMs: v.union(v.number(), v.null()),
  uncertaintyMs: v.union(v.number(), v.null()),
  error: v.union(v.string(), v.null()),
});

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
  returns: v.object({
    /** Variação máxima admitida (30 s). */
    toleranceMs: v.number(),
    intervalMinutes: v.number(),
    /**
     * `never`: nenhuma conferência ainda; `over_tolerance`: a última leitura
     * passou da tolerância; `failing`: conferências seguidas sem leitura.
     */
    alert: v.union(v.literal("never"), v.literal("over_tolerance"), v.literal("failing"), v.null()),
    consecutiveFailures: v.number(),
    last: v.union(checkRowValidator, v.null()),
    lastMeasured: v.union(checkRowValidator, v.null()),
    /** Maior diferença das conferências lidas (até 31 dias). */
    worst: v.union(checkRowValidator, v.null()),
    windowCount: v.number(),
    overToleranceCount: v.number(),
    recent: v.array(checkRowValidator),
  }),
  handler: async (ctx) => await getServerTimeStatus(ctx),
});
