/**
 * Marcação de ponto (API do componente): a tela de marcação, o registro, o
 * comprovante (art. 79) e o histórico da própria pessoa. O app confere quem
 * é a pessoa e se ela bate ponto antes de chamar; aqui ela chega como
 * `user: { userId, name }`.
 */

import { v } from "convex/values";
import { query } from "./_generated/server";
import { actorValidator } from "./lib/effects";
import { pontoMutation } from "./lib/functions";
import type { GeofencedProject } from "./model/timeClockDb";
import { getPunchContext, listMyDays, listMyPunches, registerPunch } from "./model/timeClockRegister";
import { getMyPunchReceipt, getPunchReceiptForPdf } from "./model/timeClockReceipt";
import { cancelMyRequest, requestMissedPunch } from "./model/timeClockReview";
import {
  myDaysValidator,
  punchContextValidator,
  punchRegisterReceiptValidator,
  punchRowValidator,
  receiptForPdfValidator,
  worksiteValidator,
} from "./model/timeClockPunchValidators";
import { punchReceiptDataValidator } from "./model/timeClockValidators";
import {
  timeClockDeclarableRole,
  timeClockOfflineClockEvidence,
  timeClockPunchKind,
} from "./validators";

function geofenced(
  worksites: Array<{ projectId: string; name: string; latitude: number; longitude: number; radiusMeters: number }>
): GeofencedProject[] {
  return worksites.map(({ projectId, ...rest }) => ({ _id: projectId, ...rest }));
}

/** Tudo que a tela de marcação precisa. `allowed` e as obras com cerca vêm do app. */
export const getContext = query({
  args: {
    user: actorValidator,
    date: v.string(),
    allowed: v.boolean(),
    worksites: v.array(worksiteValidator),
  },
  returns: punchContextValidator,
  handler: async (ctx, args) =>
    await getPunchContext(ctx, args.user, {
      date: args.date,
      allowed: args.allowed,
      worksites: geofenced(args.worksites),
    }),
});

/** Comprovante de uma marcação da própria pessoa (art. 80). */
export const myReceipt = query({
  args: { userId: v.string(), punchId: v.string() },
  returns: punchReceiptDataValidator,
  handler: async (ctx, args) => await getMyPunchReceipt(ctx, args.userId, args.punchId),
});

/**
 * Dados do PDF do comprovante: a própria marcação, ou qualquer uma para quem
 * vê as de todos (`canReadAll`, o RH no app).
 */
export const receiptForPdf = query({
  args: { userId: v.string(), canReadAll: v.boolean(), punchId: v.string() },
  returns: receiptForPdfValidator,
  handler: async (ctx, args) =>
    await getPunchReceiptForPdf(ctx, { userId: args.userId, canReadAll: args.canReadAll }, args.punchId),
});

/** Histórico das marcações da pessoa no período (mais recentes primeiro). */
export const myPunches = query({
  args: { user: actorValidator, from: v.string(), to: v.string(), today: v.optional(v.string()) },
  returns: v.array(punchRowValidator),
  handler: async (ctx, { user, ...input }) => await listMyPunches(ctx, user, input),
});

/** Dias da pessoa no período, lidos. `today` é a data de hoje no aparelho. */
export const myDays = query({
  args: { user: actorValidator, from: v.string(), to: v.string(), today: v.string() },
  returns: myDaysValidator,
  handler: async (ctx, { user, ...input }) => await listMyDays(ctx, user, input),
});

/** A pessoa informa um horário que esqueceu de marcar (vai para o RH). */
export const requestMissed = pontoMutation({
  args: {
    user: actorValidator,
    date: v.string(),
    role: timeClockPunchKind,
    /** Minutos desde 00:00 (Brasília). */
    minute: v.number(),
    /** Justificativa do esquecimento (obrigatória). */
    reason: v.string(),
  },
  returns: v.id("clockPunchRequests"),
  handler: async (ctx, { user, ...input }) => await requestMissedPunch(ctx, user, input),
});

/** A pessoa desiste de um horário informado que o RH ainda não analisou. */
export const cancelRequest = pontoMutation({
  args: { user: actorValidator, requestId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await cancelMyRequest(ctx, args.user, args.requestId);
    return null;
  },
});

/**
 * Registra uma marcação. Idempotente por `clientPunchId`. A foto chega já
 * conferida pelo app (`photo`: id no armazenamento dele e quando chegou).
 */
export const register = pontoMutation({
  args: {
    user: actorValidator,
    clientPunchId: v.string(),
    capturedAt: v.number(),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    accuracyMeters: v.optional(v.number()),
    photo: v.optional(v.object({ storageId: v.string(), uploadedAt: v.number() })),
    photoCapturedAt: v.optional(v.number()),
    offline: v.optional(v.boolean()),
    deviceModel: v.optional(v.string()),
    appVersion: v.optional(v.string()),
    declaredRole: v.optional(timeClockDeclarableRole),
    missed: v.optional(v.array(v.object({ role: timeClockPunchKind, minute: v.number() }))),
    missedReason: v.optional(v.string()),
    clockEvidence: v.optional(timeClockOfflineClockEvidence),
    worksites: v.array(worksiteValidator),
  },
  returns: punchRegisterReceiptValidator,
  handler: async (ctx, { user, worksites, ...input }) =>
    await registerPunch(ctx, user, { ...input, worksites: geofenced(worksites) }),
});
