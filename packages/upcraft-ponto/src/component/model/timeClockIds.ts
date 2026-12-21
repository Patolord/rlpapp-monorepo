/**
 * Ids que chegam de fora do componente (do app, do aparelho, de uma tela
 * aberta) são texto. Um id do componente vale direto; um id de antes da
 * migração (o do registro no app) é procurado em `legacyId`. Um id antigo
 * pode ter o formato de um id da mesma tabela do componente sem existir nela:
 * por isso a busca em `legacyId` vem também quando o id normalizado não acha nada.
 */

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { MutationCtx } from "../lib/effects";

type Ctx = QueryCtx | MutationCtx;

export async function findPunch(ctx: Ctx, id: string): Promise<Doc<"clockPunches"> | null> {
  const normalized = ctx.db.normalizeId("clockPunches", id);
  const own = normalized ? await ctx.db.get("clockPunches", normalized) : null;
  if (own) return own;
  return await ctx.db
    .query("clockPunches")
    .withIndex("by_legacy_id", (q) => q.eq("legacyId", id))
    .unique();
}

export async function findRequest(ctx: Ctx, id: string): Promise<Doc<"clockPunchRequests"> | null> {
  const normalized = ctx.db.normalizeId("clockPunchRequests", id);
  const own = normalized ? await ctx.db.get("clockPunchRequests", normalized) : null;
  if (own) return own;
  return await ctx.db
    .query("clockPunchRequests")
    .withIndex("by_legacy_id", (q) => q.eq("legacyId", id))
    .unique();
}

export async function findWorkSchedule(ctx: Ctx, id: string): Promise<Doc<"clockWorkSchedules"> | null> {
  const normalized = ctx.db.normalizeId("clockWorkSchedules", id);
  const own = normalized ? await ctx.db.get("clockWorkSchedules", normalized) : null;
  if (own) return own;
  return await ctx.db
    .query("clockWorkSchedules")
    .withIndex("by_legacy_id", (q) => q.eq("legacyId", id))
    .unique();
}

/** O id do componente de um horário, aceitando o id antigo. */
export async function resolveWorkScheduleId(
  ctx: Ctx,
  id: string
): Promise<Id<"clockWorkSchedules"> | null> {
  return (await findWorkSchedule(ctx, id))?._id ?? null;
}
