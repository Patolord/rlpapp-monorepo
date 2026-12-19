/**
 * Ponto: arquivos fiscais (AFD e AEJ), a identificação do empregador que vai
 * neles, o CPF de quem bate ponto e os eventos da ARP do REP-P (componente
 * `@upcraft/ponto`). Os arquivos são montados e assinados no servidor por
 * `timeClockSigning.ts`, que lê os dados do componente.
 */

import {
  aejDataValidator,
  afdPageValidator,
  nullableString,
  repEventValidator,
  repIdentityFields,
} from "@upcraft/ponto/returns";
import { v } from "convex/values";
import { components } from "./_generated/api";
import { pontoMutation, pontoQuery } from "./lib/rbac";
import { actorOf, mutatePonto } from "./model/hr/ponto";

/** Empregador, INPI e desenvolvedor que vão no AFD e no AEJ. */
export const getRepIdentity = pontoQuery({
  args: {},
  returns: v.object(repIdentityFields),
  handler: async (ctx) => await ctx.runQuery(components.ponto.files.getRepIdentity, {}),
});

export const saveRepIdentity = pontoMutation({
  args: repIdentityFields,
  returns: v.null(),
  handler: async (ctx, args) =>
    await mutatePonto(ctx, components.ponto.files.saveRepIdentity, { actor: actorOf(ctx.user), ...args }),
});

/** Informa (ou remove, com `cpf: null`) o CPF de quem bate ponto. */
export const setPersonCpf = pontoMutation({
  args: { userId: v.string(), cpf: nullableString, expectedCpf: v.optional(nullableString) },
  returns: v.null(),
  handler: async (ctx, args) =>
    await mutatePonto(ctx, components.ponto.files.setPersonCpf, { actor: actorOf(ctx.user), ...args }, { person: args.userId, actor: ctx.user }),
});

/**
 * Um lote dos registros do AFD ("2", "5", "6" e "7", em ordem de NSR).
 * Chame com `afterNsr: 0` e repita com `lastNsr` até `done`. Os hashes são
 * os gravados em cada marcação; `withoutCpf` lista quem marcou sem CPF
 * cadastrado (o registro sai com zeros, não bloqueia).
 */
export const getAfdPage = pontoQuery({
  args: {
    from: v.string(),
    to: v.string(),
    afterNsr: v.number(),
    limit: v.optional(v.number()),
  },
  returns: afdPageValidator,
  handler: async (ctx, args) => await ctx.runQuery(components.ponto.files.getAfdPage, args),
});

/** Eventos mais recentes da ARP (empregador, empregados e eventos sensíveis). */
export const listRepEvents = pontoQuery({
  args: { limit: v.optional(v.number()) },
  returns: v.array(repEventValidator),
  handler: async (ctx, args) => await ctx.runQuery(components.ponto.files.listRepEvents, args),
});

/**
 * Registra um evento sensível do REP-P na ARP (registro "6" do AFD):
 * indisponibilidade ("08") e volta ("07") do serviço, ou retorno de
 * energia ("02"), com uma observação que não vai no arquivo.
 */
export const recordSensitiveEvent = pontoMutation({
  args: {
    eventCode: v.union(v.literal("02"), v.literal("07"), v.literal("08")),
    note: v.optional(v.string()),
  },
  returns: v.string(),
  handler: async (ctx, args) =>
    await mutatePonto(ctx, components.ponto.files.recordSensitiveEvent, { actor: actorOf(ctx.user), ...args }),
});

/** Marcações lidas do período (até 62 dias) para o AEJ. */
export const getAejData = pontoQuery({
  args: { from: v.string(), to: v.string() },
  returns: aejDataValidator,
  handler: async (ctx, args) => await ctx.runQuery(components.ponto.files.getAejData, args),
});
