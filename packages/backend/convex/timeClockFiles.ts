/**
 * Ponto: arquivos fiscais (AFD e AEJ), a identificação do empregador que vai
 * neles e o CPF de quem bate ponto. O web lê os dados por aqui e monta os
 * arquivos com `@rlpapp/shared/rh/repFiles`.
 */

import { v } from "convex/values";
import { pontoMutation, pontoQuery } from "./lib/rbac";
import {
  getRepIdentityView,
  readAejData,
  readAfdPage,
  setPersonCpf as savePersonCpf,
  updateRepIdentity,
} from "./model/hr/timeClockRepFiles";
import { timeClockWorkSchedule } from "./schema/hr";

const nullableString = v.union(v.string(), v.null());

const repIdentityFields = {
  employerDocument: nullableString,
  employerName: nullableString,
  cnoOrCaepf: nullableString,
  inpiNumber: nullableString,
  developerDocument: nullableString,
  developerName: nullableString,
  developerEmail: nullableString,
};

const missingCpfValidator = v.array(
  v.object({ userId: v.id("users"), personName: v.string() })
);

/** Empregador, INPI e desenvolvedor que vão no AFD e no AEJ. */
export const getRepIdentity = pontoQuery({
  args: {},
  returns: v.object(repIdentityFields),
  handler: async (ctx) => await getRepIdentityView(ctx),
});

export const saveRepIdentity = pontoMutation({
  args: repIdentityFields,
  returns: v.null(),
  handler: async (ctx, args) => {
    await updateRepIdentity(ctx, ctx.user, args);
    return null;
  },
});

/** Informa (ou remove, com `cpf: null`) o CPF de quem bate ponto. */
export const setPersonCpf = pontoMutation({
  args: { userId: v.id("users"), cpf: nullableString, expectedCpf: v.optional(nullableString) },
  returns: v.null(),
  handler: async (ctx, args) => {
    await savePersonCpf(ctx, ctx.user, args);
    return null;
  },
});

/**
 * Um lote dos registros "7" do AFD. Chame com `afterNsr: 0` e
 * `previousHash: ""` e repita com `lastNsr`/`lastHash` até `done`.
 * Se faltar CPF, descarte os lotes e reinicie após o cadastro.
 */
export const getAfdPage = pontoQuery({
  args: {
    from: v.string(),
    to: v.string(),
    afterNsr: v.number(),
    previousHash: v.string(),
    limit: v.optional(v.number()),
  },
  returns: v.object({
    records: v.array(v.string()),
    lastNsr: v.number(),
    lastHash: v.string(),
    done: v.boolean(),
    missingCpf: missingCpfValidator,
  }),
  handler: async (ctx, args) => await readAfdPage(ctx, args),
});

/** Marcações lidas do período (até 62 dias) para o AEJ. */
export const getAejData = pontoQuery({
  args: { from: v.string(), to: v.string() },
  returns: v.object({
    from: v.string(),
    to: v.string(),
    schedules: v.array(v.object({ code: v.string(), schedule: timeClockWorkSchedule })),
    people: v.array(
      v.object({
        userId: v.id("users"),
        name: v.string(),
        cpf: nullableString,
        marks: v.array(
          v.object({
            at: v.number(),
            kind: v.union(v.literal("E"), v.literal("S"), v.literal("D")),
            seq: v.number(),
            informed: v.boolean(),
            scheduleCode: nullableString,
            reason: nullableString,
          })
        ),
      })
    ),
    missingCpf: missingCpfValidator,
  }),
  handler: async (ctx, args) => await readAejData(ctx, args),
});
