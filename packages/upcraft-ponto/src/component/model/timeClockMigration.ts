/**
 * Importação dos registros de um ponto que já existia no app (antes do
 * componente). O app lê as tabelas antigas em lotes e manda cada lote para
 * `importBatch`; o componente grava os registros com os mesmos valores (NSR,
 * hashes, horários) e guarda:
 *
 * - `legacyId`: o id antigo (para achar o registro pelo id que um aparelho
 *   ou uma tela ainda tenham, e para refazer as referências entre tabelas);
 * - `createdAt`: o `_creationTime` antigo, que o AFD, o histórico do CPF e a
 *   ordem dos tratamentos usam (o `_creationTime` não pode ser escolhido).
 *
 * Nenhum hash cobre o id do registro nem o `_creationTime`: o hash interno
 * cobre NSR, empregador, pessoa (id do usuário no app, que não muda),
 * instantes, posição, foto (id no armazenamento do app, que não muda),
 * sem internet, papel informado, alertas e o hash anterior; o do registro "7"
 * cobre NSR, instante, CPF, hora da gravação (o `recordedAt` gravado ou, sem
 * ele, o `createdAt`) e sem internet. Copiar os campos como estão mantém as
 * duas cadeias conferindo.
 *
 * Os lotes são gravados na ordem de `_creationTime` de cada tabela, então a
 * ordem relativa dos registros importados se mantém no componente.
 */

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { MutationCtx } from "../lib/effects";
import { ruleViolation } from "../lib/errors";
import { componentState } from "../lib/functions";
import { upsertPerson, type PersonInput } from "./timeClockPeople";
import { setChainEmployerId } from "./timeClockDb";

import { IMPORT_TABLES, type ImportTable } from "../importTables";

export { IMPORT_TABLES, type ImportTable };

/** Tabelas que ganham `createdAt` do `_creationTime` antigo. */
const WITH_CREATED_AT: ReadonlySet<ImportTable> = new Set([
  "clockPunches",
  "clockRepEvents",
  "clockPunchRequests",
  "clockPunchAdjustments",
]);

/** Tabelas que precisam estar vazias para começar (o NSR recomeçaria). */
const MUST_BE_EMPTY = ["clockPunches", "clockRepEvents", "timeClockCounters"] as const;

export const MAX_IMPORT_BATCH = 500;

type LegacyDoc = Record<string, unknown> & { _id: string; _creationTime: number };

export async function getImportState(ctx: QueryCtx | MutationCtx) {
  return await componentState(ctx);
}

/** Começa (ou retoma) a importação. Recusa se o componente já grava marcações. */
export async function startImport(ctx: MutationCtx, chainEmployerId: string): Promise<void> {
  const state = await componentState(ctx);
  if (state?.status === "importing") return;
  if (state?.status === "live") throw ruleViolation("O ponto já está no componente; a importação acabou.");
  for (const table of MUST_BE_EMPTY) {
    if (await ctx.db.query(table).first()) {
      throw ruleViolation(`O componente já tem registros em ${table}: a importação só começa com ele vazio.`);
    }
  }
  await ctx.db.insert("clockComponentState", {
    key: "default",
    status: "importing",
    startedAt: Date.now(),
    chainEmployerId,
  });
}

async function requireImporting(ctx: MutationCtx) {
  const state = await componentState(ctx);
  if (state?.status !== "importing") throw ruleViolation("Nenhuma importação em andamento.");
  return state;
}

async function workScheduleIdOf(ctx: MutationCtx, legacyId: unknown) {
  if (legacyId === undefined) return undefined;
  const doc = await ctx.db
    .query("clockWorkSchedules")
    .withIndex("by_legacy_id", (q) => q.eq("legacyId", String(legacyId)))
    .unique();
  if (!doc) throw ruleViolation(`Horário ${String(legacyId)} não importado ainda.`);
  return doc._id;
}

async function punchIdOf(ctx: MutationCtx, legacyId: unknown) {
  const doc = await ctx.db
    .query("clockPunches")
    .withIndex("by_legacy_id", (q) => q.eq("legacyId", String(legacyId)))
    .unique();
  if (!doc) throw ruleViolation(`Marcação ${String(legacyId)} não importada ainda.`);
  return doc._id;
}

/** Os campos do registro antigo como o componente os grava. */
async function toComponentFields(ctx: MutationCtx, table: ImportTable, legacy: LegacyDoc) {
  const { _id, _creationTime, ...fields } = legacy;
  const doc: Record<string, unknown> = { ...fields, legacyId: _id };
  if (WITH_CREATED_AT.has(table)) doc.createdAt = _creationTime;
  if (table === "clockScheduleChanges" || table === "clockWorkScheduleVersions") {
    doc.workScheduleId = await workScheduleIdOf(ctx, fields.workScheduleId);
  }
  if (table === "clockPunchAdjustments") doc.punchId = await punchIdOf(ctx, fields.punchId);
  return doc;
}

/** A tabela e o cursor do próximo lote (`null`: a importação das tabelas acabou). */
export function nextImport(state: { importTable?: string; importCursor?: string | null }) {
  const table = (state.importTable ?? IMPORT_TABLES[0]) as ImportTable | "done";
  return table === "done" ? null : { table, cursor: state.importCursor ?? null };
}

/**
 * Grava um lote de registros antigos, o da tabela e do cursor que
 * `nextImport` indica, e guarda onde parou (`nextCursor`, ou a próxima tabela
 * quando `done`) na mesma transação: um lote nunca entra duas vezes e a
 * importação retoma de onde parou.
 */
export async function importBatch(
  ctx: MutationCtx,
  input: { table: ImportTable; cursor: string | null; docs: LegacyDoc[]; nextCursor: string; done: boolean }
): Promise<number> {
  const state = await requireImporting(ctx);
  const expected = nextImport(state);
  if (!expected || expected.table !== input.table || expected.cursor !== input.cursor) {
    throw ruleViolation("Lote fora de ordem: leia de novo onde a importação parou (migration.status).");
  }
  if (input.docs.length > MAX_IMPORT_BATCH) throw ruleViolation(`Lote acima de ${MAX_IMPORT_BATCH} registros.`);
  for (const legacy of input.docs) {
    const doc = await toComponentFields(ctx, input.table, legacy);
    // O documento passa pela validação do esquema do componente na gravação.
    await ctx.db.insert(input.table, doc as never);
  }
  const index = IMPORT_TABLES.indexOf(input.table);
  const counts = { ...(state.importCounts ?? {}) };
  counts[input.table] = (counts[input.table] ?? 0) + input.docs.length;
  await ctx.db.patch("clockComponentState", state._id, {
    importTable: input.done ? (IMPORT_TABLES[index + 1] ?? "done") : input.table,
    importCursor: input.done ? null : input.nextCursor,
    importCounts: counts,
  });
  return input.docs.length;
}

/** O espelho das pessoas, sem registro na ARP (a ARP antiga vem em `clockRepEvents`). */
export async function importPeople(ctx: MutationCtx, people: PersonInput[]): Promise<void> {
  await requireImporting(ctx);
  for (const person of people) await upsertPerson(ctx, person);
}

/** Quantos registros uma página de uma tabela tem (para conferir com o app). */
export async function countPage(
  ctx: QueryCtx,
  input: { table: ImportTable | "clockPeople"; cursor: string | null; numItems: number }
) {
  const page = await ctx.db
    .query(input.table)
    .paginate({ cursor: input.cursor, numItems: Math.min(Math.max(1, input.numItems), 4000) });
  return { count: page.page.length, cursor: page.continueCursor, done: page.isDone };
}

/** Desfaz um lote do que foi importado (só durante a importação, para recomeçar). */
export async function clearBatch(
  ctx: MutationCtx,
  table: ImportTable | "clockPeople"
): Promise<{ deleted: number; done: boolean }> {
  await requireImporting(ctx);
  const docs = await ctx.db.query(table).take(MAX_IMPORT_BATCH);
  for (const doc of docs as Array<Doc<typeof table>>) await ctx.db.delete(table, doc._id as never);
  return { deleted: docs.length, done: docs.length < MAX_IMPORT_BATCH };
}

/** Volta a importação ao começo (depois de apagar o que entrou com `clearBatch`). */
export async function resetImport(ctx: MutationCtx): Promise<void> {
  const state = await requireImporting(ctx);
  for (const table of [...IMPORT_TABLES, "clockPeople" as const]) {
    if (await ctx.db.query(table).first()) throw ruleViolation(`Apague antes os registros de ${table}.`);
  }
  await ctx.db.patch("clockComponentState", state._id, {
    importTable: undefined,
    importCursor: undefined,
    importCounts: undefined,
    verifiedAt: undefined,
  });
}

/** A conferência do app passou: guarda quando. */
export async function markVerified(ctx: MutationCtx): Promise<void> {
  const state = await requireImporting(ctx);
  if (nextImport(state)) throw ruleViolation("A importação das tabelas ainda não acabou.");
  await ctx.db.patch("clockComponentState", state._id, { verifiedAt: Date.now() });
}

/**
 * Vira a chave: o componente passa a gravar. Fixa nas configurações o
 * empregador da cadeia interna (o que entrou no hash das marcações antigas).
 */
export async function goLive(ctx: MutationCtx): Promise<void> {
  const state = await requireImporting(ctx);
  if (!state.verifiedAt) throw ruleViolation("Confira a importação antes de virar a chave.");
  if (state.chainEmployerId) await setChainEmployerId(ctx, state.chainEmployerId);
  await ctx.db.patch("clockComponentState", state._id, { status: "live", liveAt: Date.now() });
}
