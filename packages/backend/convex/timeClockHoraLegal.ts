/**
 * Relógio do REP-P × Hora Legal Brasileira (Portaria 671, Anexo IX, item 2).
 * O cron "ponto: conferir hora legal" chama `check` de hora em hora; a leitura
 * das fontes, a gravação e a situação ficam em `model/hr/timeClockHoraLegal.ts`.
 */

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation } from "./_generated/server";
import { pontoQuery } from "./lib/rbac";
import {
  getServerTimeStatus,
  measureServerTime,
  recordServerTimeCheck,
} from "./model/hr/timeClockHoraLegal";
import { timeClockServerTimeSource, timeClockServerTimeStatus } from "./schema/hrClock";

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

/** Lê a Hora Legal e grava a diferença do relógio do servidor. */
export const check = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const reading = await measureServerTime();
    await ctx.runMutation(internal.timeClockHoraLegal.record, reading);
    return null;
  },
});

export const record = internalMutation({
  args: readingFields,
  returns: v.null(),
  handler: async (ctx, args) => await recordServerTimeCheck(ctx, args),
});

/** Situação do relógio do REP-P para o painel do ponto (aviso ao RH). */
export const status = pontoQuery({
  args: {},
  returns: v.object({
    /** Variação máxima admitida (30 s). */
    toleranceMs: v.number(),
    intervalMinutes: v.number(),
    /**
     * `never`: nenhuma conferência ainda; `over_tolerance`: a última leitura
     * passou da tolerância; `failing`: conferências seguidas sem leitura.
     */
    alert: v.union(
      v.literal("never"),
      v.literal("over_tolerance"),
      v.literal("failing"),
      v.null()
    ),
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
