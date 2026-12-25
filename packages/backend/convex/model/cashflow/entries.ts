import { v, type Infer, type ObjectType } from "convex/values";
import { isCashDay } from "@rlpapp/shared/financeiro/cashflow";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { diffFields, logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { cashDirection, cashEntryCategory } from "../../schema/cashflow";

/** Lançamentos do caixa: o que não tem medição, OC, contrato nem folha no app. */

const MAX_ENTRIES = 1000;
const nullableDay = v.union(v.string(), v.null());

export const cashEntryFields = {
  direction: cashDirection,
  category: cashEntryCategory,
  description: v.string(),
  amountCents: v.number(),
  dueOn: v.string(),
  monthly: v.boolean(),
  /** Último dia em que o mensal vale; null = sem fim. */
  endsOn: nullableDay,
  /** Dia em que foi pago ou recebido; só nos que não repetem. */
  settledOn: nullableDay,
};
type EntryInput = ObjectType<typeof cashEntryFields>;

export const cashEntryValidator = v.object({ _id: v.id("cashEntries"), ...cashEntryFields });

/**
 * Os mensais, os avulsos em aberto (de qualquer data: o vencido pesa hoje) e os
 * já pagos mais novos.
 */
export async function readCashEntries(
  ctx: QueryCtx
): Promise<{ entries: Doc<"cashEntries">[]; truncated: boolean }> {
  const byState = (monthly: boolean) =>
    ctx.db
      .query("cashEntries")
      .withIndex("by_monthly_and_settledOn_and_dueOn", (q) =>
        q.eq("monthly", monthly).eq("settledOn", undefined)
      )
      .order("desc")
      .take(MAX_ENTRIES);
  const [monthly, open, settled] = await Promise.all([
    byState(true),
    byState(false),
    ctx.db
      .query("cashEntries")
      .withIndex("by_monthly_and_settledOn_and_dueOn", (q) =>
        q.eq("monthly", false).gt("settledOn", "")
      )
      .order("desc")
      .take(MAX_ENTRIES),
  ]);
  return {
    entries: [...monthly, ...open, ...settled],
    truncated: monthly.length === MAX_ENTRIES || open.length === MAX_ENTRIES,
  };
}

export async function listCashEntries(
  ctx: QueryCtx
): Promise<Infer<typeof cashEntryValidator>[]> {
  const { entries } = await readCashEntries(ctx);
  return entries.map((entry) => ({
    _id: entry._id,
    direction: entry.direction,
    category: entry.category,
    description: entry.description,
    amountCents: entry.amountCents,
    dueOn: entry.dueOn,
    monthly: entry.monthly,
    endsOn: entry.endsOn ?? null,
    settledOn: entry.settledOn ?? null,
  }));
}

function readEntry(input: EntryInput) {
  const description = input.description.trim();
  if (!description) throw ruleViolation("Descreva o lançamento");
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
    throw ruleViolation("O valor do lançamento precisa ser maior que zero");
  }
  for (const day of [input.dueOn, input.endsOn, input.settledOn]) {
    if (day !== null && !isCashDay(day)) throw ruleViolation("Informe uma data válida");
  }
  if (input.monthly && input.settledOn !== null) {
    throw ruleViolation("Um lançamento mensal conta sozinho no dia: não é marcado como pago");
  }
  if (input.endsOn !== null && input.endsOn < input.dueOn) {
    throw ruleViolation("O fim não pode ser antes do primeiro vencimento");
  }
  return {
    direction: input.direction,
    category: input.category,
    description,
    amountCents: input.amountCents,
    dueOn: input.dueOn,
    monthly: input.monthly,
    endsOn: input.monthly ? (input.endsOn ?? undefined) : undefined,
    settledOn: input.settledOn ?? undefined,
  };
}

export async function addCashEntry(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: EntryInput
): Promise<Id<"cashEntries">> {
  const entry = readEntry(input);
  const entryId = await ctx.db.insert("cashEntries", {
    ...entry,
    createdAt: Date.now(),
    createdByUserId: user._id,
  });
  await logAudit(ctx, user, {
    action: "create",
    tableName: "cashEntries",
    recordId: entryId,
    entityLabel: entry.description,
  });
  return entryId;
}

export async function updateCashEntry(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: EntryInput & { entryId: Id<"cashEntries"> }
): Promise<void> {
  const existing = await ctx.db.get("cashEntries", input.entryId);
  if (!existing) throw notFound("Lançamento não encontrado");
  const entry = readEntry(input);
  const changes = diffFields<Partial<Doc<"cashEntries">>>(existing, entry, [
    "direction",
    "category",
    "description",
    "amountCents",
    "dueOn",
    "monthly",
    "endsOn",
    "settledOn",
  ]);
  if (changes.length === 0) return;
  await ctx.db.patch("cashEntries", input.entryId, {
    ...entry,
    updatedAt: Date.now(),
    updatedByUserId: user._id,
  });
  await logAudit(ctx, user, {
    action: "update",
    tableName: "cashEntries",
    recordId: input.entryId,
    entityLabel: entry.description,
    changes,
  });
}

export async function removeCashEntry(
  ctx: MutationCtx,
  user: Doc<"users">,
  entryId: Id<"cashEntries">
): Promise<void> {
  const existing = await ctx.db.get("cashEntries", entryId);
  if (!existing) throw notFound("Lançamento não encontrado");
  await ctx.db.delete("cashEntries", entryId);
  await logAudit(ctx, user, {
    action: "delete",
    tableName: "cashEntries",
    recordId: entryId,
    entityLabel: existing.description,
    snapshotBefore: existing,
  });
}
