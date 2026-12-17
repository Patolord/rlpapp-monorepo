/**
 * Marcação de ponto pelo app RLP.
 *
 * Quem marca é o próprio usuário autenticado, desde que tenha a permissão
 * `ponto.registrar` (liberada pelo RH em Ponto → Configurações ou pela
 * administração em Configurações → Usuários). Não há vínculo com o cadastro de
 * funcionários. O servidor atribui o horário oficial, o NSR e o hash do
 * comprovante (o do registro "7" do AFD) e classifica a posição contra as
 * cercas das obras. O comprovante (art. 79 da Portaria 671) volta na
 * marcação e fica disponível depois em `myReceipt`. O que cada
 * marcação é (entrada, almoço, saída) vem da leitura do dia; o app manda junto
 * o que a pessoa respondeu e os horários que ela esqueceu de marcar.
 */

import { v } from "convex/values";
import { internalQuery } from "./_generated/server";
import { authedMutation, authedQuery, registrarPontoMutation, requireUser } from "./lib/rbac";
import {
  getPunchContext,
  listMyDays,
  listMyPunches,
  registerPunch,
} from "./model/hr/timeClockRegister";
import { getMyPunchReceipt, getPunchReceiptForPdf } from "./model/hr/timeClockReceipt";
import { cancelMyRequest, requestMissedPunch } from "./model/hr/timeClockReview";
import { dayDetailValidator, punchReceiptDataValidator } from "./model/hr/timeClockValidators";
import {
  timeClockDeclarableRole,
  timeClockGeofenceStatus,
  timeClockPunchFlag,
  timeClockPunchKind,
  timeClockPunchRole,
  timeClockRequestStatus,
  timeClockRoleBasis,
  timeClockWorkSchedule,
} from "./schema/hr";
import { timeClockOfflineClockEvidence } from "./schema/hrClock";

// ---------------------------------------------------------------------------
// Validadores
// ---------------------------------------------------------------------------

const rulesValidator = v.object({
  photoRequired: v.boolean(),
  locationRequired: v.boolean(),
  duplicateWindowMinutes: v.number(),
});

const worksiteValidator = v.object({
  projectId: v.id("projects"),
  name: v.string(),
  latitude: v.number(),
  longitude: v.number(),
  radiusMeters: v.number(),
});

const punchValidator = v.object({
  _id: v.id("clockPunches"),
  date: v.string(),
  punchedAt: v.number(),
  timeLabel: v.string(),
  sequence: v.number(),
  /** Papel na leitura do dia. */
  kind: timeClockPunchRole,
  basis: timeClockRoleBasis,
  geofenceStatus: timeClockGeofenceStatus,
  worksiteName: v.union(v.string(), v.null()),
  latitude: v.union(v.number(), v.null()),
  longitude: v.union(v.number(), v.null()),
  photoUrl: v.union(v.string(), v.null()),
  offline: v.boolean(),
  nsr: v.number(),
  /** Hash do comprovante (registro "7" do AFD); `null` = ainda em cálculo. */
  hash: v.union(v.string(), v.null()),
  /** Alertas da marcação (sem foto, sem localização...). */
  flags: v.array(timeClockPunchFlag),
  /** Horários esquecidos enviados junto que ficaram de fora. */
  missedNotSent: v.number(),
});

const receiptValidator = v.object({
  punchId: v.id("clockPunches"),
  personName: v.string(),
  date: v.string(),
  punchedAt: v.number(),
  timeLabel: v.string(),
  sequence: v.number(),
  /** Papel na leitura do dia. */
  kind: timeClockPunchRole,
  geofenceStatus: timeClockGeofenceStatus,
  worksiteName: v.union(v.string(), v.null()),
  nsr: v.number(),
  /** Hash do comprovante (registro "7" do AFD); `null` = ainda em cálculo. */
  hash: v.union(v.string(), v.null()),
  /** Alertas da marcação: ela foi registrada, mas o RH vai conferir. */
  flags: v.array(timeClockPunchFlag),
  /** `true` quando o `clientPunchId` já existia (reenvio da fila offline). */
  duplicate: v.boolean(),
  /** Horários esquecidos enviados junto que não conferiam e ficaram de fora. */
  missedNotSent: v.number(),
  /** Comprovante de Registro de Ponto do Trabalhador (art. 79). */
  comprovante: punchReceiptDataValidator,
});

// ---------------------------------------------------------------------------
// API pública (qualquer usuário autenticado e ativo)
// ---------------------------------------------------------------------------

/**
 * Tudo que a tela de marcação precisa: se o usuário bate ponto, regras, cercas
 * das obras e as marcações do dia.
 */
export const getContext = authedQuery({
  args: { date: v.string() },
  returns: v.object({
    /** Dia do contexto ("YYYY-MM-DD"), para o app não misturar um cache antigo. */
    date: v.string(),
    allowed: v.boolean(),
    personName: v.string(),
    rules: rulesValidator,
    /** Jornada do dia pelo horário da pessoa (o dela ou o padrão da empresa). */
    schedule: timeClockWorkSchedule,
    /** O horário dá folga neste dia (a jornada vem sem almoço previsto). */
    dayOff: v.boolean(),
    /** Nome do horário (`null`: jornada antiga). */
    scheduleName: v.union(v.string(), v.null()),
    /** A semana do horário, de domingo a sábado (`null` = folga), para o app ler outro dia sem internet. */
    week: v.array(v.union(timeClockWorkSchedule, v.null())),
    worksites: v.array(worksiteValidator),
    punches: v.array(punchValidator),
    /** Horários esquecidos já informados hoje (pendentes ou aprovados). */
    requests: v.array(
      v.object({
        _id: v.id("clockPunchRequests"),
        role: timeClockPunchRole,
        minute: v.number(),
        status: timeClockRequestStatus,
      })
    ),
  }),
  handler: async (ctx, args) => await getPunchContext(ctx, ctx.user, args.date),
});

/**
 * Comprovante de uma marcação da própria pessoa (art. 80: acesso depois de
 * cada marcação, sem pedir a ninguém). Também para quem não bate mais ponto.
 */
export const myReceipt = authedQuery({
  args: { punchId: v.id("clockPunches") },
  returns: punchReceiptDataValidator,
  handler: async (ctx, args) => await getMyPunchReceipt(ctx, ctx.user, args.punchId),
});

/**
 * Dados do PDF assinado do comprovante (`timeClockSigning.receiptPdf`), sob a
 * identidade de quem pediu: a própria marcação, ou qualquer uma com
 * `rh.ponto.read`.
 */
export const readReceiptForPdf = internalQuery({
  args: { punchId: v.id("clockPunches") },
  returns: v.object({
    receipt: punchReceiptDataValidator,
    developer: v.union(v.object({ name: v.string(), document: v.union(v.string(), v.null()) }), v.null()),
  }),
  handler: async (ctx, args) => await getPunchReceiptForPdf(ctx, await requireUser(ctx), args.punchId),
});

/** Histórico das marcações do usuário autenticado no período. */
export const myPunches = authedQuery({
  args: { from: v.string(), to: v.string(), today: v.optional(v.string()) },
  returns: v.array(punchValidator),
  handler: async (ctx, args) => await listMyPunches(ctx, ctx.user, args),
});

/**
 * Dias do usuário autenticado no período, lidos: o papel de cada marcação, os
 * horários informados e o que falta. `today` é a data de hoje no aparelho.
 */
export const myDays = authedQuery({
  args: { from: v.string(), to: v.string(), today: v.string() },
  returns: v.object({
    schedule: timeClockWorkSchedule,
    /** Até quantos dias atrás dá para informar um horário esquecido. */
    missedRequestMaxAgeDays: v.number(),
    days: v.array(dayDetailValidator),
  }),
  handler: async (ctx, args) => await listMyDays(ctx, ctx.user, args),
});

/**
 * Informa um horário que a pessoa esqueceu de marcar, com justificativa e
 * dentro do prazo do RH (Configurações). Vai para o RH aprovar; até lá aparece
 * como pendente. Um pedido pendente da mesma posição é atualizado.
 */
export const requestMissed = registrarPontoMutation({
  args: {
    date: v.string(),
    role: timeClockPunchKind,
    /** Minutos desde 00:00 (Brasília). */
    minute: v.number(),
    /** Justificativa do esquecimento (obrigatória). */
    reason: v.string(),
  },
  returns: v.id("clockPunchRequests"),
  handler: async (ctx, args) => await requestMissedPunch(ctx, ctx.user, args),
});

/** Desiste de um horário informado que o RH ainda não analisou. */
export const cancelRequest = registrarPontoMutation({
  args: { requestId: v.id("clockPunchRequests") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await cancelMyRequest(ctx, ctx.user, args.requestId);
    return null;
  },
});

/**
 * Hora do servidor (o relógio do REP-P), para o app mostrar a hora certa e
 * guardar a diferença do relógio do aparelho (Anexo IX, item 3). Mutação, não
 * query: a resposta de uma query fica em cache e a hora seria velha. Não grava
 * nada.
 */
export const serverTime = authedMutation({
  args: {},
  returns: v.number(),
  handler: async () => Date.now(),
});

/** URL de upload da foto da marcação (Convex Storage). */
export const generatePhotoUploadUrl = registrarPontoMutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => await ctx.storage.generateUploadUrl(),
});

/**
 * Registra uma marcação. Idempotente por `clientPunchId`: reenvios da fila
 * offline devolvem o comprovante já emitido.
 */
export const register = registrarPontoMutation({
  args: {
    clientPunchId: v.string(),
    /** Relógio do aparelho no toque em "Registrar ponto". */
    capturedAt: v.number(),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    accuracyMeters: v.optional(v.number()),
    photoStorageId: v.optional(v.id("_storage")),
    /** Quando a foto foi tirada (expira em 5 min). */
    photoCapturedAt: v.optional(v.number()),
    /** Marcação feita sem internet e enviada depois. */
    offline: v.optional(v.boolean()),
    deviceModel: v.optional(v.string()),
    appVersion: v.optional(v.string()),
    /** O que a pessoa respondeu quando o app perguntou (ex.: "saio e volto"). */
    declaredRole: v.optional(timeClockDeclarableRole),
    /** Horários esquecidos informados junto (minutos desde 00:00, Brasília). */
    missed: v.optional(v.array(v.object({ role: timeClockPunchKind, minute: v.number() }))),
    /** Justificativa dos horários esquecidos; sem ela, eles ficam de fora. */
    missedReason: v.optional(v.string()),
    /**
     * Só sem internet: referência para conferir o relógio do aparelho (as
     * versões antigas do app não mandam e a marcação fica "não conferida").
     */
    clockEvidence: v.optional(timeClockOfflineClockEvidence),
  },
  returns: receiptValidator,
  handler: async (ctx, args) => await registerPunch(ctx, ctx.user, args),
});
