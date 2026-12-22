/**
 * Ponto: a cópia dos registros do ponto do app (tabelas `clock*` e
 * `timeClockCounters` do schema do app) para o componente REP-P. Roteiro no
 * README ("4.1 Ponto"); as funções que se rodam com `npx convex run` ficam em
 * `convex/timeClockMigration.ts`.
 *
 * - Cada lote lê uma página da tabela antiga, na ordem de criação, e a grava no
 *   componente (`migration.importBatch`) com o cursor seguinte, tudo na mesma
 *   transação: um lote nunca entra duas vezes e a cópia retoma de onde parou.
 * - Os registros vão com os mesmos valores (NSR, hashes, horários); o id
 *   antigo fica em `legacyId` e o `_creationTime` antigo em `createdAt`.
 * - As tabelas antigas não mudam (ficam só para leitura até serem apagadas
 *   num deploy futuro).
 */

import { IMPORT_TABLES, type ImportTable } from "@upcraft/ponto/client";
import { components, internal } from "../../_generated/api";
import type { ActionCtx, MutationCtx, QueryCtx } from "../../_generated/server";
import { clockPersonOf, refreshClockPerson } from "./ponto";

/** Empregador que entrou no hash da cadeia interna das marcações do app. */
export const LEGACY_CHAIN_EMPLOYER_ID = "RLP ENGENHARIA";

/** Registros por lote (bem abaixo dos limites de leitura e escrita de uma transação). */
export const IMPORT_BATCH = 200;
const PEOPLE_BATCH = 200;
const COUNT_BATCH = 2000;

export { IMPORT_TABLES, type ImportTable };

/** Começa (ou retoma) a cópia: o componente passa a recusar gravações. */
export async function startImport(ctx: MutationCtx): Promise<void> {
  await ctx.runMutation(components.ponto.migration.start, { chainEmployerId: LEGACY_CHAIN_EMPLOYER_ID });
}

/** Uma página do cadastro de pessoas para o espelho do componente. */
export async function importPeoplePage(
  ctx: MutationCtx,
  cursor: string | null
): Promise<{ count: number; cursor: string; done: boolean }> {
  const page = await ctx.db.query("users").paginate({ cursor, numItems: PEOPLE_BATCH });
  await ctx.runMutation(components.ponto.migration.importPeople, {
    people: page.page.map(clockPersonOf),
  });
  return { count: page.page.length, cursor: page.continueCursor, done: page.isDone };
}

/**
 * Copia o próximo lote (o que o componente diz em `migration.status.next`).
 * `null` quando as tabelas acabaram.
 */
export async function importNextBatch(
  ctx: MutationCtx
): Promise<{ table: ImportTable; count: number; done: boolean } | null> {
  const { status, next } = await ctx.runQuery(components.ponto.migration.status, {});
  if (status !== "importing" || !next) return null;
  const page = await ctx.db
    .query(next.table)
    .paginate({ cursor: next.cursor, numItems: IMPORT_BATCH });
  await ctx.runMutation(components.ponto.migration.importBatch, {
    table: next.table,
    cursor: next.cursor,
    docs: page.page,
    nextCursor: page.continueCursor,
    done: page.isDone,
  });
  return { table: next.table, count: page.page.length, done: page.isDone };
}

/** Uma página de usuários para `refreshPeople` (espelho sem liberação). */
export async function refreshPeoplePage(
  ctx: MutationCtx,
  cursor: string | null
): Promise<{ cursor: string; done: boolean }> {
  const page = await ctx.db.query("users").paginate({ cursor, numItems: PEOPLE_BATCH });
  for (const user of page.page) await refreshClockPerson(ctx, null, user._id);
  return { cursor: page.continueCursor, done: page.isDone };
}

/** Quantos registros uma página da tabela antiga tem (para a conferência). */
export async function countLegacyPage(ctx: QueryCtx, table: ImportTable, cursor: string | null) {
  const page = await ctx.db.query(table).paginate({ cursor, numItems: COUNT_BATCH });
  return { count: page.page.length, cursor: page.continueCursor, done: page.isDone };
}

/** O maior NSR usado no app (o contador antigo), para conferir com o componente. */
export async function legacyNsr(ctx: QueryCtx): Promise<number | null> {
  const counter = await ctx.db
    .query("timeClockCounters")
    .withIndex("by_key", (q) => q.eq("key", "nsr"))
    .unique();
  return counter?.value ?? null;
}

export type ImportCheck = {
  ok: boolean;
  tables: { table: string; legacy: number; component: number }[];
  nsr: { legacy: number | null; component: number | null };
  chain: { checked: number; issues: unknown[] };
  problems: string[];
};

/**
 * Confere a cópia: o cadastro das pessoas é copiado de novo (o que mudou
 * durante a cópia entra), as contagens de cada tabela batem, o NSR do
 * componente é o do app e as duas cadeias de hashes (a interna e a do
 * registro "7") conferem do NSR 1 ao último. Passando, marca a conferência.
 */
export async function verifyImport(ctx: ActionCtx): Promise<ImportCheck> {
  const problems: string[] = [];
  let cursor: string | null = null;
  for (;;) {
    const page: { done: boolean; cursor: string } = await ctx.runMutation(
      internal.timeClockMigration.importPeopleOnce,
      { cursor }
    );
    if (page.done) break;
    cursor = page.cursor;
  }

  const component = await ctx.runQuery(components.ponto.migration.status, {});
  const { legacyNsr: nsrBefore } = await ctx.runQuery(internal.timeClockMigration.status, {});
  if (component.status !== "importing") problems.push(`Componente em "${component.status}", não em importação.`);
  if (component.next) problems.push(`A cópia ainda não acabou (próxima tabela: ${component.next.table}).`);

  const tables = [];
  for (const table of IMPORT_TABLES) {
    let legacy = 0;
    let imported = 0;
    let legacyCursor: string | null = null;
    for (;;) {
      const page: { count: number; cursor: string; done: boolean } = await ctx.runQuery(
        internal.timeClockMigration.countLegacyPage,
        { table, cursor: legacyCursor }
      );
      legacy += page.count;
      if (page.done) break;
      legacyCursor = page.cursor;
    }
    let componentCursor: string | null = null;
    for (;;) {
      const page: { count: number; cursor: string; done: boolean } = await ctx.runQuery(
        components.ponto.migration.countPage,
        { table, cursor: componentCursor, numItems: 2000 }
      );
      imported += page.count;
      if (page.done) break;
      componentCursor = page.cursor;
    }
    // As conferências da Hora Legal continuam entrando no componente durante a cópia.
    const matches = table === "clockServerTimeChecks" ? imported >= legacy : imported === legacy;
    if (!matches) problems.push(`${table}: ${legacy} no app, ${imported} no componente.`);
    tables.push({ table, legacy, component: imported });
  }
  if (component.nsr !== nsrBefore) {
    problems.push(`NSR: ${nsrBefore ?? "nenhum"} no app, ${component.nsr ?? "nenhum"} no componente.`);
  }

  let checked = 0;
  const issues: unknown[] = [];
  let fromNsr: number | null = 1;
  while (fromNsr !== null) {
    const batch: { checked: number; issues: unknown[]; nextNsr: number | null } = await ctx.runQuery(
      components.ponto.presence.verifyPunchChain,
      { fromNsr }
    );
    checked += batch.checked;
    issues.push(...batch.issues);
    fromNsr = batch.nextNsr;
  }
  if (issues.length > 0) problems.push(`Cadeia de hashes: ${issues.length} problema(s).`);

  const ok = problems.length === 0;
  if (ok) await ctx.runMutation(components.ponto.migration.markVerified, {});
  return {
    ok,
    tables,
    nsr: { legacy: nsrBefore, component: component.nsr },
    chain: { checked, issues },
    problems,
  };
}
