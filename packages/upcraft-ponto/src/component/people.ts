/**
 * Quem bate ponto e as regras (API do componente). O app mantém o espelho das
 * pessoas (`sync`) a cada mudança no cadastro do usuário; a liberação da
 * marcação e a localização em serviço são permissões do app.
 */

import { v } from "convex/values";
import { query } from "./_generated/server";
import { actorValidator } from "./lib/effects";
import { pontoMutation } from "./lib/functions";
import {
  editTimeClockSettings,
  getTimeClockSettingsView,
  listPeopleClockInfo,
  refreshPerson,
  syncPerson,
} from "./model/timeClockSettings";
import { timeClockSettingsValidator } from "./model/timeClockValidators";
import { timeClockWorkSchedule } from "./validators";

export const personValidator = v.object({
  userId: v.string(),
  name: v.string(),
  login: v.union(v.string(), v.null()),
  active: v.boolean(),
  /** Tem a permissão de bater ponto (mesmo inativa). */
  permitted: v.boolean(),
});

/**
 * O estado de uma pessoa depois de uma mudança no app (ou a exclusão dela).
 * Quem passa a bater ponto sem CPF é recusado; a ARP acompanha (registro "5").
 */
export const sync = pontoMutation({
  args: {
    actor: v.union(actorValidator, v.null()),
    person: v.union(personValidator, v.object({ userId: v.string(), removed: v.literal(true) })),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await syncPerson(ctx, args.actor, args.person);
    return null;
  },
});

/**
 * O cadastro atual de uma pessoa antes de uma operação sobre ela (incluir
 * horário, CPF, jornada, marcação): grava o espelho sem tratar como
 * liberação, para quem o app criou sem avisar o componente.
 */
export const refresh = pontoMutation({
  args: { actor: v.union(actorValidator, v.null()), person: personValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    await refreshPerson(ctx, args.actor, args.person);
    return null;
  },
});

/** Horário e CPF de cada pessoa pedida, para a lista "Quem bate ponto". */
export const clockInfo = query({
  args: { userIds: v.array(v.string()) },
  returns: v.array(
    v.object({
      userId: v.string(),
      workScheduleId: v.union(v.string(), v.null()),
      workScheduleName: v.union(v.string(), v.null()),
      legacySchedule: v.union(timeClockWorkSchedule, v.null()),
      cpf: v.union(v.string(), v.null()),
    })
  ),
  handler: async (ctx, args) => await listPeopleClockInfo(ctx, args.userIds),
});

/** Regras do ponto. */
export const getSettings = query({
  args: {},
  returns: timeClockSettingsValidator,
  handler: async (ctx) => await getTimeClockSettingsView(ctx),
});

export const updateSettings = pontoMutation({
  args: {
    actor: actorValidator,
    manDayCostCents: v.optional(v.number()),
    photoRequired: v.optional(v.boolean()),
    locationRequired: v.optional(v.boolean()),
    duplicateWindowMinutes: v.optional(v.number()),
    missedRequestMaxAgeDays: v.optional(v.number()),
    entryReminderTime: v.optional(v.union(v.string(), v.null())),
    exitReminderTime: v.optional(v.union(v.string(), v.null())),
    reminderWeekdays: v.optional(v.array(v.number())),
  },
  returns: v.null(),
  handler: async (ctx, { actor, ...input }) => {
    await editTimeClockSettings(ctx, actor, input);
    return null;
  },
});

/**
 * A pessoa tem horários informados ou incluídos no ponto? Um horário incluído
 * pelo RH precisa da pessoa (nome e CPF nos arquivos fiscais): o app não
 * apaga o cadastro dela.
 */
export const hasClockRecords = query({
  args: { userId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) =>
    (await ctx.db
      .query("clockPunchRequests")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first()) !== null,
});
