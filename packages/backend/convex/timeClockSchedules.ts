/**
 * Ponto (RH): horários com nome (RH > Ponto > Horários). Cada horário diz os
 * períodos de trabalho de cada dia da semana (ou folga); cada pessoa que bate
 * ponto segue um horário, ou o padrão da empresa. A leitura do dia, as
 * sugestões de horário esquecido, os lembretes e o horário contratual do AEJ
 * usam o horário do dia da semana. Toda mudança vale de hoje em diante.
 * A lógica fica no componente REP-P (`@upcraft/ponto`, `schedules.ts`).
 */

import { workSchedulesViewValidator } from "@upcraft/ponto/returns";
import { timeClockWeekSchedule } from "@upcraft/ponto/validators";
import { v } from "convex/values";
import { components } from "./_generated/api";
import { pontoMutation, pontoQuery } from "./lib/rbac";
import { actorOf, mutatePonto } from "./model/hr/ponto";

/** Horários, o padrão da empresa e quantas pessoas seguem cada um. */
export const list = pontoQuery({
  args: {},
  returns: workSchedulesViewValidator,
  handler: async (ctx) => await ctx.runQuery(components.ponto.schedules.list, {}),
});

/**
 * Cria um horário. `days`: 7 posições de domingo a sábado, cada uma com um ou
 * dois períodos (minutos desde 00:00, Brasília) ou `null` (folga).
 */
export const create = pontoMutation({
  args: { name: v.string(), active: v.boolean(), days: timeClockWeekSchedule },
  returns: v.string(),
  handler: async (ctx, args) =>
    await mutatePonto(ctx, components.ponto.schedules.create, { actor: actorOf(ctx.user), ...args }),
});

/** Edita nome, status e horários (horários novos valem de hoje em diante). */
export const update = pontoMutation({
  args: {
    workScheduleId: v.string(),
    name: v.string(),
    active: v.boolean(),
    days: timeClockWeekSchedule,
  },
  returns: v.null(),
  handler: async (ctx, args) =>
    await mutatePonto(ctx, components.ponto.schedules.update, { actor: actorOf(ctx.user), ...args }),
});

/** Apaga um horário nunca usado (o usado fica no histórico: inative). */
export const remove = pontoMutation({
  args: { workScheduleId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) =>
    await mutatePonto(ctx, components.ponto.schedules.remove, { actor: actorOf(ctx.user), ...args }),
});

/** Horário padrão da empresa (quem não tem horário próprio), de hoje em diante. */
export const setDefault = pontoMutation({
  args: { workScheduleId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) =>
    await mutatePonto(ctx, components.ponto.schedules.setDefault, { actor: actorOf(ctx.user), ...args }),
});

/** Põe a pessoa num horário (ou, com `null`, no padrão da empresa), de hoje em diante. */
export const assign = pontoMutation({
  args: {
    userId: v.string(),
    workScheduleId: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) =>
    await mutatePonto(ctx, components.ponto.schedules.assign, { actor: actorOf(ctx.user), ...args }, { person: args.userId, actor: ctx.user }),
});
