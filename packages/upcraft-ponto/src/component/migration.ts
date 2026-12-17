/**
 * Migração (API do componente): a importação dos registros de um ponto que já
 * existia no app (ver `model/timeClockMigration.ts`) e as migrações de dados
 * do REP-P que rodam depois da virada (hash do registro "7" das marcações
 * antigas, estado inicial da ARP e os horários a partir da jornada antiga).
 *
 * Roteiro (o app conduz, ver o README do app, "4.1 Ponto"): `start` →
 * `importPeople` e `importBatch` por tabela, na ordem de `IMPORT_TABLES` →
 * conferência (contagens com `countPage`, cadeia com `presence.verifyPunchChain`)
 * → `markVerified` → `goLive` → migrações do REP-P.
 */

import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { withEffects } from "./lib/effects";
import { pontoMutation } from "./lib/functions";
import { backfillPunchAfdHashes, recordInitialRepState } from "./model/timeClockAfd";
import {
  clearBatch as clearImportedBatch,
  countPage as countTablePage,
  getImportState,
  goLive as switchToComponent,
  importBatch as importLegacyBatch,
  importPeople as importPeopleMirror,
  IMPORT_TABLES,
  markVerified as saveVerified,
  startImport,
} from "./model/timeClockMigration";
import { migrateLegacyWorkSchedules } from "./model/timeClockSchedules";
import { personValidator } from "./people";

const importTable = v.union(...IMPORT_TABLES.map((table) => v.literal(table)));

/** Situação: `none` (instalação nova, grava), `importing` ou `live`. */
export const status = query({
  args: {},
  returns: v.object({
    status: v.union(v.literal("none"), v.literal("importing"), v.literal("live")),
    startedAt: v.union(v.number(), v.null()),
    verifiedAt: v.union(v.number(), v.null()),
    liveAt: v.union(v.number(), v.null()),
  }),
  handler: async (ctx) => {
    const state = await getImportState(ctx);
    return {
      status: state?.status ?? ("none" as const),
      startedAt: state?.startedAt ?? null,
      verifiedAt: state?.verifiedAt ?? null,
      liveAt: state?.liveAt ?? null,
    };
  },
});

/** Começa (ou retoma) a importação; as gravações ficam recusadas até `goLive`. */
export const start = mutation({
  args: { chainEmployerId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await startImport(withEffects(ctx), args.chainEmployerId);
    return null;
  },
});

/** Grava um lote de registros antigos de uma tabela (`_id` e `_creationTime` inclusos). */
export const importBatch = mutation({
  args: { table: importTable, docs: v.array(v.any()) },
  returns: v.number(),
  handler: async (ctx, args) => await importLegacyBatch(withEffects(ctx), args),
});

/** O espelho das pessoas (sem ARP). */
export const importPeople = mutation({
  args: { people: v.array(personValidator) },
  returns: v.null(),
  handler: async (ctx, args) => {
    await importPeopleMirror(withEffects(ctx), args.people);
    return null;
  },
});

/** Quantos registros uma página de uma tabela do componente tem. */
export const countPage = query({
  args: {
    table: v.union(importTable, v.literal("clockPeople")),
    cursor: v.union(v.string(), v.null()),
    numItems: v.number(),
  },
  returns: v.object({ count: v.number(), cursor: v.string(), done: v.boolean() }),
  handler: async (ctx, args) => await countTablePage(ctx, args),
});

/** Apaga um lote do que foi importado (só durante a importação, para recomeçar). */
export const clearBatch = mutation({
  args: { table: v.union(importTable, v.literal("clockPeople")) },
  returns: v.object({ deleted: v.number(), done: v.boolean() }),
  handler: async (ctx, args) => await clearImportedBatch(withEffects(ctx), args.table),
});

export const markVerified = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await saveVerified(withEffects(ctx));
    return null;
  },
});

/** Vira a chave: o componente passa a gravar. */
export const goLive = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await switchToComponent(withEffects(ctx));
    return null;
  },
});

/** REP-P: completa o hash do registro "7" das marcações antigas, em lotes por NSR. */
export const backfillAfdHashes = pontoMutation({
  args: { afterNsr: v.number() },
  returns: v.object({ filled: v.number(), nextAfterNsr: v.union(v.number(), v.null()) }),
  handler: async (ctx, args) => await backfillPunchAfdHashes(ctx, args.afterNsr),
});

/** REP-P: grava na ARP o estado de hoje (registro "2" e inclusões "5" que faltam). */
export const recordInitialArp = pontoMutation({
  args: {},
  returns: v.object({ employer: v.boolean(), people: v.number() }),
  handler: async (ctx) => await recordInitialRepState(ctx),
});

/** Converte a jornada antiga que vale hoje em horários com nome. */
export const migrateWorkSchedules = pontoMutation({
  args: {},
  returns: v.object({ created: v.number(), companyMigrated: v.boolean(), peopleMigrated: v.number() }),
  handler: async (ctx) => await migrateLegacyWorkSchedules(ctx),
});
