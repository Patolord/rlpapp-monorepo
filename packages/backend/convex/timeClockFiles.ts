/**
 * Ponto: arquivos fiscais (AFD e AEJ), a identificação do empregador que vai
 * neles, o CPF de quem bate ponto e os eventos da ARP do REP-P. Os arquivos
 * são montados (com `@rlpapp/shared/rh/afd` e `@rlpapp/shared/rh/repFiles`) e
 * assinados no servidor por `timeClockSigning.ts`, que lê os dados por aqui.
 */

import { v } from "convex/values";
import { pontoMutation, pontoQuery } from "./lib/rbac";
import { recordSensitiveEvent as saveSensitiveEvent } from "./model/hr/timeClockArp";
import { listRecentRepEvents, readAfdPage } from "./model/hr/timeClockAfd";
import {
  getRepIdentityView,
  readAejData,
  setPersonCpf as savePersonCpf,
  updateRepIdentity,
} from "./model/hr/timeClockRepFiles";
import { repEventValidator } from "./model/hr/timeClockValidators";
import { timeClockWorkSchedule } from "./schema/hr";

const nullableString = v.union(v.string(), v.null());

const repIdentityFields = {
  employerDocument: nullableString,
  employerName: nullableString,
  cnoOrCaepf: nullableString,
  serviceLocation: nullableString,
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
  returns: v.object({
    records: v.array(v.string()),
    lastNsr: v.number(),
    done: v.boolean(),
    withoutCpf: missingCpfValidator,
  }),
  handler: async (ctx, args) => await readAfdPage(ctx, args),
});

/** Eventos mais recentes da ARP (empregador, empregados e eventos sensíveis). */
export const listRepEvents = pontoQuery({
  args: { limit: v.optional(v.number()) },
  returns: v.array(repEventValidator),
  handler: async (ctx, args) => await listRecentRepEvents(ctx, args.limit ?? 50),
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
  returns: v.id("clockRepEvents"),
  handler: async (ctx, args) => await saveSensitiveEvent(ctx, ctx.user, args),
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
