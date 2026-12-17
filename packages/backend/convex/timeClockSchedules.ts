/**
 * Ponto (RH): horários com nome (RH > Ponto > Horários). Cada horário diz os
 * períodos de trabalho de cada dia da semana (ou folga); cada pessoa que bate
 * ponto segue um horário, ou o padrão da empresa. A leitura do dia, as
 * sugestões de horário esquecido, os lembretes e o horário contratual do AEJ
 * usam o horário do dia da semana. Toda mudança vale de hoje em diante.
 * A lógica fica em `model/hr/timeClockSchedules.ts`.
 */

import { v } from "convex/values";
import { pontoMutation, pontoQuery } from "./lib/rbac";
import {
  assignWorkSchedule,
  createWorkSchedule,
  listWorkSchedules,
  removeWorkSchedule,
  setDefaultWorkSchedule,
  updateWorkSchedule,
} from "./model/hr/timeClockSchedules";
import { workSchedulesViewValidator } from "./model/hr/timeClockValidators";
import { timeClockWeekSchedule } from "./schema/hr";

/** Horários, o padrão da empresa e quantas pessoas seguem cada um. */
export const list = pontoQuery({
  args: {},
  returns: workSchedulesViewValidator,
  handler: async (ctx) => await listWorkSchedules(ctx),
});

/**
 * Cria um horário. `days`: 7 posições de domingo a sábado, cada uma com um ou
 * dois períodos (minutos desde 00:00, Brasília) ou `null` (folga).
 */
export const create = pontoMutation({
  args: { name: v.string(), active: v.boolean(), days: timeClockWeekSchedule },
  returns: v.id("clockWorkSchedules"),
  handler: async (ctx, args) => await createWorkSchedule(ctx, ctx.user, args),
});

/** Edita nome, status e horários (horários novos valem de hoje em diante). */
export const update = pontoMutation({
  args: {
    workScheduleId: v.id("clockWorkSchedules"),
    name: v.string(),
    active: v.boolean(),
    days: timeClockWeekSchedule,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await updateWorkSchedule(ctx, ctx.user, args);
    return null;
  },
});

/** Apaga um horário nunca usado (o usado fica no histórico: inative). */
export const remove = pontoMutation({
  args: { workScheduleId: v.id("clockWorkSchedules") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await removeWorkSchedule(ctx, ctx.user, args.workScheduleId);
    return null;
  },
});

/** Horário padrão da empresa (quem não tem horário próprio), de hoje em diante. */
export const setDefault = pontoMutation({
  args: { workScheduleId: v.id("clockWorkSchedules") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await setDefaultWorkSchedule(ctx, ctx.user, args.workScheduleId);
    return null;
  },
});

/** Põe a pessoa num horário (ou, com `null`, no padrão da empresa), de hoje em diante. */
export const assign = pontoMutation({
  args: {
    userId: v.id("users"),
    workScheduleId: v.union(v.id("clockWorkSchedules"), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await assignWorkSchedule(ctx, ctx.user, args);
    return null;
  },
});
