/**
 * Ponto (RH): painel de presença ("agora", dia e mês), tratamento das
 * marcações (horários esquecidos, papel e desconsiderar), cercas das obras,
 * quem bate ponto pelo app e regras da marcação. A marcação em si fica em
 * `timeClockPunch.ts` e os horários em `timeClockSchedules.ts`.
 *
 * Os registros são do componente REP-P (`@upcraft/ponto`, ver
 * `model/hr/ponto.ts`); aqui ficam a permissão e o que é do app (obras,
 * usuários, fotos). Cada pessoa do ponto é um usuário do app com a permissão
 * `ponto.registrar`; cada local é uma obra cadastrada com cerca.
 */

import {
  monthMissedCountsValidator,
  pendingRequestValidator,
  personDayValidator,
  timeClockChainCheckValidator,
  timeClockDayValidator,
  timeClockLiveStatusValidator,
  timeClockMonthIntegrityValidator,
  timeClockMonthStatsValidator,
  timeClockSettingsValidator,
} from "@upcraft/ponto/returns";
import { timeClockDeclarableRole, timeClockWorkSchedule } from "@upcraft/ponto/validators";
import { v } from "convex/values";
import { components } from "./_generated/api";
import { internalQuery } from "./_generated/server";
import { packable, packedArg, packedOr } from "./lib/packedResult";
import { obrasEmServicoQuery, pontoMutation, pontoQuery } from "./lib/rbac";
import { inServiceValidator, listPeopleInService } from "./model/hr/inService";
import {
  actorOf,
  authorizePunchPhoto as authorizePhoto,
  geofencedWorksites,
  mutatePonto,
  projectNames,
} from "./model/hr/ponto";
import {
  listTimeClockPeople,
  listTimeClockWorksites,
  setProjectTimeClockGeofence,
  setUserClocksIn,
  setUserSharesLocation,
} from "./model/hr/timeClockSettings";
import { projectGeofence, projectLocationSource } from "./schema/engineering";

// ---------------------------------------------------------------------------
// Presença
// ---------------------------------------------------------------------------

/**
 * Presença do dia. `today` (a data de hoje no navegador) diz se o dia ainda
 * está em andamento: aí só conta como faltando o que já devia ter acontecido.
 */
export const getDay = pontoQuery({
  args: { date: v.string(), today: v.optional(v.string()), ...packedArg },
  returns: packable(timeClockDayValidator),
  handler: async (ctx, { packed, ...args }) =>
    packedOr(packed, await ctx.runQuery(components.ponto.presence.getDay, {
      ...args,
      worksites: await geofencedWorksites(ctx),
    })),
});

/**
 * Quem está em serviço agora e em qual obra, para a engenharia: só isso, sem
 * horários, posição ou marcações (que seguem em `rh.ponto.read`).
 */
export const listInService = obrasEmServicoQuery({
  args: { date: v.string() },
  returns: inServiceValidator,
  handler: async (ctx, { date }) => await listPeopleInService(ctx, date),
});

/**
 * "Agora": onde está cada pessoa e quem está em cada obra, a partir da última
 * marcação do dia. O cliente informa a data civil (Brasília) de hoje.
 */
export const getLiveStatus = pontoQuery({
  args: { date: v.string(), ...packedArg },
  returns: packable(timeClockLiveStatusValidator),
  handler: async (ctx, { packed, ...args }) =>
    packedOr(packed, await ctx.runQuery(components.ponto.presence.getLiveStatus, {
      ...args,
      worksites: await geofencedWorksites(ctx),
    })),
});

/** Só os totais de `getLiveStatus`, para quem não mostra as pessoas. */
export const getLiveSummary = pontoQuery({
  args: { date: v.string() },
  returns: timeClockLiveStatusValidator.fields.summary,
  handler: async (ctx, args) => {
    const live = await ctx.runQuery(components.ponto.presence.getLiveStatus, {
      ...args,
      worksites: await geofencedWorksites(ctx),
    });
    return live.summary;
  },
});

export const getMonthStats = pontoQuery({
  args: { year: v.number(), month: v.number() },
  returns: timeClockMonthStatsValidator,
  handler: async (ctx, args) =>
    await ctx.runQuery(components.ponto.presence.getMonthStats, {
      ...args,
      projectNames: await projectNames(ctx),
    }),
});

/**
 * Integridade do mês: selo da cadeia de hashes (NSR e hash da última
 * marcação), marcações com alerta e sinais de horários informados demais ou
 * repetidos (o "ponto britânico" que a Justiça do Trabalho desconsidera).
 */
export const getMonthIntegrity = pontoQuery({
  args: { year: v.number(), month: v.number() },
  returns: timeClockMonthIntegrityValidator,
  handler: async (ctx, args) => await ctx.runQuery(components.ponto.presence.getMonthIntegrity, args),
});

/**
 * Confere a cadeia de hashes das marcações a partir de `fromNsr` (um lote por
 * chamada; continue com `nextNsr` até ele voltar `null`).
 */
export const verifyPunchChain = pontoQuery({
  args: { fromNsr: v.number(), limit: v.optional(v.number()) },
  returns: timeClockChainCheckValidator,
  handler: async (ctx, args) => await ctx.runQuery(components.ponto.presence.verifyPunchChain, args),
});

/**
 * Autoriza a foto de uma marcação para a rota HTTP `/time-clock/photo/:punchId`.
 * A permissão é conferida a cada pedido; o storage nunca expõe uma URL ao
 * cliente, então quem perde `rh.ponto.read` deixa de ver as fotos na hora.
 */
export const authorizePunchPhoto = internalQuery({
  args: { punchId: v.string() },
  returns: v.union(
    v.object({ status: v.literal("ok"), storageId: v.id("_storage") }),
    v.object({
      status: v.union(v.literal("unauthenticated"), v.literal("forbidden"), v.literal("not_found")),
    })
  ),
  handler: async (ctx, args) => await authorizePhoto(ctx, args.punchId),
});

// ---------------------------------------------------------------------------
// Tratamento (horários esquecidos e papel das marcações)
// ---------------------------------------------------------------------------

/** Horários esquecidos informados pelas pessoas, esperando o RH. */
export const listPendingMissed = pontoQuery({
  args: {},
  returns: v.array(pendingRequestValidator),
  handler: async (ctx) => await ctx.runQuery(components.ponto.review.listPendingMissed, {}),
});

/**
 * Esquecimentos de cada pessoa no mês (horários informados pela pessoa ou
 * incluídos pelo RH), para o contador e o alerta do painel.
 */
export const getMonthMissedCounts = pontoQuery({
  args: { year: v.number(), month: v.number() },
  returns: monthMissedCountsValidator,
  handler: async (ctx, args) => await ctx.runQuery(components.ponto.review.getMonthMissedCounts, args),
});

/** O dia de uma pessoa lido, com o histórico de tratamento. */
export const getPersonDay = pontoQuery({
  args: { userId: v.string(), date: v.string(), today: v.optional(v.string()) },
  returns: personDayValidator,
  handler: async (ctx, args) => await ctx.runQuery(components.ponto.review.getPersonDay, args),
});

/**
 * Aprova ou recusa (com motivo) um horário informado pela pessoa. `revision`
 * é a do pedido que o RH viu (`listPendingMissed`/`getPersonDay`).
 */
export const reviewMissed = pontoMutation({
  args: {
    requestId: v.string(),
    revision: v.number(),
    approve: v.boolean(),
    note: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) =>
    await mutatePonto(ctx, components.ponto.review.reviewMissed, { actor: actorOf(ctx.user), ...args }),
});

/** Inclui um horário que faltou no dia de uma pessoa (com motivo). */
export const includeMissed = pontoMutation({
  args: {
    userId: v.string(),
    date: v.string(),
    role: timeClockDeclarableRole,
    /** Minutos desde 00:00 (Brasília). */
    minute: v.number(),
    reason: v.string(),
  },
  returns: v.string(),
  handler: async (ctx, args) =>
    await mutatePonto(ctx, components.ponto.review.includeMissed, { actor: actorOf(ctx.user), ...args }, { person: args.userId, actor: ctx.user }),
});

/**
 * Trata uma marcação: muda o papel, desconsidera ou volta à leitura
 * automática (sempre com motivo). A marcação registrada não muda.
 */
export const adjustPunch = pontoMutation({
  args: {
    punchId: v.string(),
    action: v.union(v.literal("set_role"), v.literal("set_aside"), v.literal("clear")),
    role: v.optional(timeClockDeclarableRole),
    reason: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) =>
    await mutatePonto(ctx, components.ponto.review.adjustPunch, { actor: actorOf(ctx.user), ...args }),
});

// ---------------------------------------------------------------------------
// Cercas das obras
// ---------------------------------------------------------------------------

/** Obras ativas e a cerca do ponto de cada uma (sem cerca: `geofence` nulo). */
export const listWorksites = pontoQuery({
  args: packedArg,
  returns: packable(v.array(
    v.object({
      projectId: v.id("projects"),
      name: v.string(),
      address: v.union(v.string(), v.null()),
      status: v.union(v.string(), v.null()),
      geofence: v.union(projectGeofence, v.null()),
      /** Cerca sugerida pela posição da obra no mapa; só vale depois de salva. */
      suggestion: v.union(
        v.object({
          ...projectGeofence.fields,
          source: projectLocationSource,
          approximate: v.boolean(),
        }),
        v.null()
      ),
      /** Outras obras com cerca no mesmo lugar: a marcação conta só para uma. */
      overlaps: v.array(v.string()),
    })
  )),
  handler: async (ctx, { packed }) => packedOr(packed, await listTimeClockWorksites(ctx)),
});

/** Define (ou remove, com `geofence: null`) a cerca do ponto de uma obra. */
export const setProjectGeofence = pontoMutation({
  args: {
    projectId: v.id("projects"),
    geofence: v.union(projectGeofence, v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await setProjectTimeClockGeofence(ctx, ctx.user, args);
    return null;
  },
});

// ---------------------------------------------------------------------------
// Quem bate ponto
// ---------------------------------------------------------------------------

/** Usuários ativos e se cada um bate ponto pelo app. */
export const listClockPeople = pontoQuery({
  args: packedArg,
  returns: packable(v.array(
    v.object({
      userId: v.id("users"),
      name: v.string(),
      login: v.union(v.string(), v.null()),
      clocksIn: v.boolean(),
      /** Horário da pessoa de hoje em diante (`null`: o padrão da empresa). */
      workScheduleId: v.union(v.string(), v.null()),
      workScheduleName: v.union(v.string(), v.null()),
      /** Jornada própria antiga (de antes dos horários), enquanto ainda vale. */
      legacySchedule: v.union(timeClockWorkSchedule, v.null()),
      /** CPF (só dígitos) para os arquivos fiscais. */
      cpf: v.union(v.string(), v.null()),
      employeeId: v.union(v.id("employees"), v.null()),
      /** Compartilha a localização em serviço. */
      sharesLocation: v.boolean(),
      /** Quando deu ciência do aviso atual de localização em serviço. */
      locationNoticeAt: v.union(v.number(), v.null()),
    })
  )),
  handler: async (ctx, { packed }) => packedOr(packed, await listTimeClockPeople(ctx)),
});

/**
 * Libera ou retira a marcação de ponto de um usuário. Mexe só na permissão
 * `ponto.registrar` dos ajustes individuais (os demais acessos do usuário são
 * da administração, em Configurações → Usuários).
 */
export const setClocksIn = pontoMutation({
  args: { userId: v.id("users"), enabled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await setUserClocksIn(ctx, ctx.user, args);
    return null;
  },
});

/**
 * Liga ou desliga a localização em serviço de quem bate ponto. Ligada, o app
 * compartilha a última posição da pessoa da entrada à saída (fora o almoço),
 * depois que ela dá ciência do aviso. Desligar apaga a posição guardada.
 */
export const setSharesLocation = pontoMutation({
  args: { userId: v.id("users"), enabled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await setUserSharesLocation(ctx, ctx.user, args);
    return null;
  },
});

// ---------------------------------------------------------------------------
// Regras
// ---------------------------------------------------------------------------

export const getTimeClockSettings = pontoQuery({
  args: {},
  returns: timeClockSettingsValidator,
  handler: async (ctx) => await ctx.runQuery(components.ponto.people.getSettings, {}),
});

export const updateTimeClockSettings = pontoMutation({
  args: {
    manDayCostCents: v.optional(v.number()),
    photoRequired: v.optional(v.boolean()),
    locationRequired: v.optional(v.boolean()),
    duplicateWindowMinutes: v.optional(v.number()),
    /** Até quantos dias atrás a pessoa informa um horário esquecido (3 a 7). */
    missedRequestMaxAgeDays: v.optional(v.number()),
    // Lembretes por push ("HH:MM" em Brasília; `null` desliga).
    entryReminderTime: v.optional(v.union(v.string(), v.null())),
    exitReminderTime: v.optional(v.union(v.string(), v.null())),
    // Dias da semana dos lembretes (0 = domingo … 6 = sábado).
    reminderWeekdays: v.optional(v.array(v.number())),
  },
  returns: v.null(),
  handler: async (ctx, args) =>
    await mutatePonto(ctx, components.ponto.people.updateSettings, { actor: actorOf(ctx.user), ...args }),
});
