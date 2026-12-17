/**
 * Arquivos fiscais (API do componente): a identificação do empregador e do
 * desenvolvedor, o CPF de quem bate ponto, os lotes do AFD, os dados do AEJ
 * e os eventos da ARP. Os arquivos inteiros, assinados, saem de `signing.ts`.
 */

import { v } from "convex/values";
import { query } from "./_generated/server";
import { actorValidator } from "./lib/effects";
import { pontoMutation } from "./lib/functions";
import { recordSensitiveEvent as saveSensitiveEvent } from "./model/timeClockArp";
import { listRecentRepEvents, readAfdPage } from "./model/timeClockAfd";
import {
  getRepIdentityView,
  readAejData,
  setPersonCpf as savePersonCpf,
  updateRepIdentity,
} from "./model/timeClockRepFiles";
import {
  aejDataValidator,
  afdPageValidator,
  nullableString,
  repIdentityFields,
} from "./model/timeClockFileValidators";
import { repEventValidator } from "./model/timeClockValidators";

/** Empregador, INPI e desenvolvedor que vão no AFD e no AEJ. */
export const getRepIdentity = query({
  args: {},
  returns: v.object(repIdentityFields),
  handler: async (ctx) => await getRepIdentityView(ctx),
});

/** Grava a identificação (e o registro "2" da ARP quando o empregador mudou). */
export const saveRepIdentity = pontoMutation({
  args: { actor: actorValidator, ...repIdentityFields },
  returns: v.null(),
  handler: async (ctx, { actor, ...input }) => {
    await updateRepIdentity(ctx, actor, input);
    return null;
  },
});

/** Informa (ou remove, com `cpf: null`) o CPF de quem bate ponto. */
export const setPersonCpf = pontoMutation({
  args: {
    actor: actorValidator,
    userId: v.string(),
    cpf: nullableString,
    expectedCpf: v.optional(nullableString),
  },
  returns: v.null(),
  handler: async (ctx, { actor, ...input }) => {
    await savePersonCpf(ctx, actor, input);
    return null;
  },
});

/** Um lote dos registros do AFD ("2", "5", "6" e "7", em ordem de NSR). */
export const getAfdPage = query({
  args: { from: v.string(), to: v.string(), afterNsr: v.number(), limit: v.optional(v.number()) },
  returns: afdPageValidator,
  handler: async (ctx, args) => await readAfdPage(ctx, args),
});

/** Eventos mais recentes da ARP. */
export const listRepEvents = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(repEventValidator),
  handler: async (ctx, args) => await listRecentRepEvents(ctx, args.limit ?? 50),
});

/** Registra um evento sensível do REP-P na ARP (registro "6"). */
export const recordSensitiveEvent = pontoMutation({
  args: {
    actor: actorValidator,
    eventCode: v.union(v.literal("02"), v.literal("07"), v.literal("08")),
    note: v.optional(v.string()),
  },
  returns: v.string(),
  handler: async (ctx, { actor, ...input }) => await saveSensitiveEvent(ctx, actor, input),
});

/** Marcações lidas do período (até 62 dias) para o AEJ. */
export const getAejData = query({
  args: { from: v.string(), to: v.string() },
  returns: aejDataValidator,
  handler: async (ctx, args) => await readAejData(ctx, args),
});
