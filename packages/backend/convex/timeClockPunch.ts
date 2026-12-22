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

import {
  myDaysValidator,
  punchReceiptDataValidator,
  punchRegisterReceiptValidator,
  receiptForPdfValidator,
} from "@upcraft/ponto/returns";
import { timeClockPunchKind } from "@upcraft/ponto/validators";
import { v } from "convex/values";
import { components } from "./_generated/api";
import { internalQuery } from "./_generated/server";
import {
  authedMutation,
  authedQuery,
  hasPermission,
  registrarPontoMutation,
  requireUser,
} from "./lib/rbac";
import { actorOf, mutatePonto } from "./model/hr/ponto";
import {
  appPunchContextValidator,
  appPunchValidator,
  getPunchContext,
  listMyPunches,
  registerPunch,
  registerPunchArgs,
} from "./model/hr/timeClockPunch";

/**
 * Tudo que a tela de marcação precisa: se o usuário bate ponto, regras, cercas
 * das obras e as marcações do dia.
 */
export const getContext = authedQuery({
  args: { date: v.string() },
  returns: appPunchContextValidator,
  handler: async (ctx, args) => await getPunchContext(ctx, ctx.user, args.date),
});

/**
 * Comprovante de uma marcação da própria pessoa (art. 80: acesso depois de
 * cada marcação, sem pedir a ninguém). Também para quem não bate mais ponto.
 */
export const myReceipt = authedQuery({
  args: { punchId: v.string() },
  returns: punchReceiptDataValidator,
  handler: async (ctx, args) =>
    await ctx.runQuery(components.ponto.punches.myReceipt, { userId: ctx.user._id, punchId: args.punchId }),
});

/**
 * Dados do PDF assinado do comprovante (`timeClockSigning.receiptPdf`), sob a
 * identidade de quem pediu: a própria marcação, ou qualquer uma com
 * `rh.ponto.read`.
 */
export const readReceiptForPdf = internalQuery({
  args: { punchId: v.string() },
  returns: receiptForPdfValidator,
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    return await ctx.runQuery(components.ponto.punches.receiptForPdf, {
      userId: user._id,
      canReadAll: hasPermission(user, "rh.ponto.read"),
      punchId: args.punchId,
    });
  },
});

/** Histórico das marcações do usuário autenticado no período. */
export const myPunches = authedQuery({
  args: { from: v.string(), to: v.string(), today: v.optional(v.string()) },
  returns: v.array(appPunchValidator),
  handler: async (ctx, args) => await listMyPunches(ctx, ctx.user, args),
});

/**
 * Dias do usuário autenticado no período, lidos: o papel de cada marcação, os
 * horários informados e o que falta. `today` é a data de hoje no aparelho.
 */
export const myDays = authedQuery({
  args: { from: v.string(), to: v.string(), today: v.string() },
  returns: myDaysValidator,
  handler: async (ctx, args) =>
    await ctx.runQuery(components.ponto.punches.myDays, { user: actorOf(ctx.user), ...args }),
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
  returns: v.string(),
  handler: async (ctx, args) =>
    await mutatePonto(ctx, components.ponto.punches.requestMissed, { user: actorOf(ctx.user), ...args }),
});

/** Desiste de um horário informado que o RH ainda não analisou. */
export const cancelRequest = registrarPontoMutation({
  args: { requestId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) =>
    await mutatePonto(ctx, components.ponto.punches.cancelRequest, {
      user: actorOf(ctx.user),
      requestId: args.requestId,
    }),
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
  args: registerPunchArgs,
  returns: punchRegisterReceiptValidator,
  handler: async (ctx, args) => await registerPunch(ctx, ctx.user, args),
});
