/**
 * Ponto: virada do ponto do app para o componente REP-P (`@upcraft/ponto`).
 * Só funções internas, rodadas com `npx convex run` na ordem do README
 * ("4.1 Ponto"):
 *
 *   npx convex run timeClockMigration:start
 *   npx convex run timeClockMigration:status        (até `next` virar null)
 *   npx convex run timeClockMigration:verify
 *   npx convex run timeClockMigration:goLive
 *
 * Entre `start` e `goLive` o componente recusa gravações com uma mensagem
 * que o app de ponto trata como falta de conexão (a marcação fica no
 * aparelho e é reenviada sozinha depois). Tudo é idempotente e retoma de
 * onde parou. A lógica fica em `model/hr/timeClockMigration.ts`.
 */

import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import {
  countLegacyPage as countLegacyTablePage,
  IMPORT_TABLES,
  importNextBatch,
  importPeoplePage,
  legacyNsr,
  refreshPeoplePage,
  startImport,
  verifyImport,
} from "./model/hr/timeClockMigration";

const importTable = v.union(...IMPORT_TABLES.map((table) => v.literal(table)));

/** Começa (ou retoma) a cópia e agenda o cadastro das pessoas e os lotes. */
export const start = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await startImport(ctx);
    await ctx.scheduler.runAfter(0, internal.timeClockMigration.importPeople, { cursor: null, then: true });
    return null;
  },
});

/** Uma página do cadastro das pessoas; agenda a seguinte e, no fim, os lotes (`then`). */
export const importPeople = internalMutation({
  args: { cursor: v.union(v.string(), v.null()), then: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const page = await importPeoplePage(ctx, args.cursor);
    if (!page.done) {
      await ctx.scheduler.runAfter(0, internal.timeClockMigration.importPeople, {
        cursor: page.cursor,
        then: args.then,
      });
    } else if (args.then) {
      await ctx.scheduler.runAfter(0, internal.timeClockMigration.importNext, {});
    }
    return null;
  },
});

/** Copia o próximo lote e agenda o seguinte, até as tabelas acabarem. */
export const importNext = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const batch = await importNextBatch(ctx);
    if (batch) await ctx.scheduler.runAfter(0, internal.timeClockMigration.importNext, {});
    else console.log("timeClockMigration: tabelas copiadas");
    return null;
  },
});

/** Onde a cópia está (o próximo lote, os registros por tabela, o NSR). */
export const status = internalQuery({
  args: {},
  returns: v.object({
    component: v.any(),
    legacyNsr: v.union(v.number(), v.null()),
  }),
  handler: async (ctx) => ({
    component: await ctx.runQuery(components.ponto.migration.status, {}),
    legacyNsr: await legacyNsr(ctx),
  }),
});

export const countLegacyPage = internalQuery({
  args: { table: importTable, cursor: v.union(v.string(), v.null()) },
  returns: v.object({ count: v.number(), cursor: v.string(), done: v.boolean() }),
  handler: async (ctx, args) => await countLegacyTablePage(ctx, args.table, args.cursor),
});

const checkValidator = v.object({
  table: v.string(),
  legacy: v.number(),
  component: v.number(),
});

/**
 * Confere a cópia: o cadastro das pessoas é copiado de novo (o que mudou
 * durante a cópia entra), as contagens de cada tabela batem, o NSR do
 * componente é o do app e as duas cadeias de hashes (a interna e a do
 * registro "7") conferem do NSR 1 ao último. Passando, marca a conferência;
 * senão, devolve o que não bateu e não marca.
 */
export const verify = internalAction({
  args: {},
  returns: v.object({
    ok: v.boolean(),
    tables: v.array(checkValidator),
    nsr: v.object({ legacy: v.union(v.number(), v.null()), component: v.union(v.number(), v.null()) }),
    chain: v.object({ checked: v.number(), issues: v.array(v.any()) }),
    problems: v.array(v.string()),
  }),
  handler: async (ctx) => await verifyImport(ctx),
});

/** Uma página do cadastro das pessoas, sem agendar a seguinte (usada por `verify`). */
export const importPeopleOnce = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.object({ count: v.number(), cursor: v.string(), done: v.boolean() }),
  handler: async (ctx, args) => await importPeoplePage(ctx, args.cursor),
});

/**
 * Marca a conferência sem `verify` (depois de olhar o que não bateu, por
 * exemplo um problema na cadeia que já existia no app antes da cópia).
 */
export const markVerified = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await ctx.runMutation(components.ponto.migration.markVerified, {});
    return null;
  },
});

/** Vira a chave: o ponto passa a gravar no componente. */
export const goLive = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await ctx.runMutation(components.ponto.migration.goLive, {});
    return null;
  },
});

/**
 * Copia o cadastro de todos os usuários para o espelho do componente, sem
 * tratar como liberação (`people.refresh`). Para um deployment que já tinha
 * usuários quando o componente chegou sem tabelas antigas (dev, staging
 * depois do `staging:seed`): `npx convex run timeClockMigration:refreshPeople`.
 */
export const refreshPeople = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const page = await refreshPeoplePage(ctx, args.cursor ?? null);
    if (!page.done) {
      await ctx.scheduler.runAfter(0, internal.timeClockMigration.refreshPeople, { cursor: page.cursor });
    }
    return null;
  },
});
