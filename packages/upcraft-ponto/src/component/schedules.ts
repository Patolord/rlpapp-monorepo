/**
 * Horários com nome (API do componente): cada horário diz os períodos de
 * trabalho de cada dia da semana; cada pessoa segue um horário ou o padrão
 * da empresa. Toda mudança vale de hoje em diante.
 */

import { v } from "convex/values";
import { query } from "./_generated/server";
import { actorValidator } from "./lib/effects";
import { pontoMutation } from "./lib/functions";
import {
  assignWorkSchedule,
  createWorkSchedule,
  listWorkSchedules,
  removeWorkSchedule,
  setDefaultWorkSchedule,
  updateWorkSchedule,
} from "./model/timeClockSchedules";
import { workSchedulesViewValidator } from "./model/timeClockValidators";
import { timeClockWeekSchedule } from "./validators";

/** Horários, o padrão da empresa e quantas pessoas seguem cada um. */
export const list = query({
  args: {},
  returns: workSchedulesViewValidator,
  handler: async (ctx) => await listWorkSchedules(ctx),
});

export const create = pontoMutation({
  args: { actor: actorValidator, name: v.string(), active: v.boolean(), days: timeClockWeekSchedule },
  returns: v.id("clockWorkSchedules"),
  handler: async (ctx, { actor, ...input }) => await createWorkSchedule(ctx, actor, input),
});

export const update = pontoMutation({
  args: {
    actor: actorValidator,
    workScheduleId: v.string(),
    name: v.string(),
    active: v.boolean(),
    days: timeClockWeekSchedule,
  },
  returns: v.null(),
  handler: async (ctx, { actor, ...input }) => {
    await updateWorkSchedule(ctx, actor, input);
    return null;
  },
});

export const remove = pontoMutation({
  args: { actor: actorValidator, workScheduleId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await removeWorkSchedule(ctx, args.actor, args.workScheduleId);
    return null;
  },
});

export const setDefault = pontoMutation({
  args: { actor: actorValidator, workScheduleId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await setDefaultWorkSchedule(ctx, args.actor, args.workScheduleId);
    return null;
  },
});

/** Põe a pessoa num horário (ou, com `null`, no padrão da empresa). */
export const assign = pontoMutation({
  args: { actor: actorValidator, userId: v.string(), workScheduleId: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { actor, ...input }) => {
    await assignWorkSchedule(ctx, actor, input);
    return null;
  },
});
