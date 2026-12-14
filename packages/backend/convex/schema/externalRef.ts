import { v } from "convex/values";

/**
 * Referência externa de um registro: de onde ele veio (`externalSource`, ex.:
 * "CO", "NF", "PRC") e qual o identificador lá (`externalId`, ex.:
 * "26.37787"). O par é único por tabela: é o que permite a uma automação
 * repetir um lançamento sem duplicar (ver `model/kernel/externalRef.ts`).
 *
 * As tabelas que usam estes campos declaram o índice
 * `by_externalSource_and_externalId`. Registros lançados à mão não têm o par.
 */
export const externalRefFields = {
  externalSource: v.optional(v.string()),
  externalId: v.optional(v.string()),
};
