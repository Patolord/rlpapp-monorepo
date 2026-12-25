import { v, type Infer, type ObjectType } from "convex/values";
import {
  DEFAULT_PAYABLE_DAYS,
  DEFAULT_RECEIVABLE_DAYS,
  cashDayOf,
  isCashDay,
} from "@rlpapp/shared/financeiro/cashflow";
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { diffFields, logAudit } from "../../lib/audit";
import { ruleViolation } from "../../lib/domainErrors";

/** O ponto de partida da previsão: o saldo informado e os ajustes da conta. */

const nullableNumber = v.union(v.number(), v.null());

/** null = ainda não informado (diferente de zero). */
export const cashSettingsFields = {
  minimumCents: nullableNumber,
  payrollChargesPercent: nullableNumber,
  revenueTaxPercent: nullableNumber,
  receivableDays: v.number(),
  payableDays: v.number(),
};
export const cashSettingsValidator = v.object(cashSettingsFields);
export type CashSettings = Infer<typeof cashSettingsValidator>;

async function findSettings(ctx: QueryCtx): Promise<Doc<"cashSettings"> | null> {
  return await ctx.db
    .query("cashSettings")
    .withIndex("by_key", (q) => q.eq("key", "default"))
    .unique();
}

export async function readCashSettings(ctx: QueryCtx): Promise<CashSettings> {
  const stored = await findSettings(ctx);
  return {
    minimumCents: stored?.minimumCents ?? null,
    payrollChargesPercent: stored?.payrollChargesPercent ?? null,
    revenueTaxPercent: stored?.revenueTaxPercent ?? null,
    receivableDays: stored?.receivableDays ?? DEFAULT_RECEIVABLE_DAYS,
    payableDays: stored?.payableDays ?? DEFAULT_PAYABLE_DAYS,
  };
}

function assertPercent(value: number | null, label: string): void {
  if (value !== null && !(value >= 0 && value <= 100)) {
    throw ruleViolation(`${label} precisa ficar entre 0% e 100%`);
  }
}

function assertTermDays(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0 || value > 180) {
    throw ruleViolation(`${label} precisa ficar entre 0 e 180 dias`);
  }
}

export async function saveCashSettings(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: ObjectType<typeof cashSettingsFields>
): Promise<void> {
  if (input.minimumCents !== null && !(Number.isSafeInteger(input.minimumCents) && input.minimumCents >= 0)) {
    throw ruleViolation("O caixa mínimo não pode ser negativo");
  }
  assertPercent(input.payrollChargesPercent, "O percentual de encargos");
  assertPercent(input.revenueTaxPercent, "O imposto sobre o faturamento");
  assertTermDays(input.receivableDays, "O prazo de recebimento");
  assertTermDays(input.payableDays, "O prazo de pagamento");

  const existing = await findSettings(ctx);
  const next = {
    key: "default" as const,
    minimumCents: input.minimumCents ?? undefined,
    payrollChargesPercent: input.payrollChargesPercent ?? undefined,
    revenueTaxPercent: input.revenueTaxPercent ?? undefined,
    receivableDays: input.receivableDays,
    payableDays: input.payableDays,
    updatedAt: Date.now(),
    updatedByUserId: user._id,
  };
  const changes = diffFields<Partial<Doc<"cashSettings">>>(existing ?? {}, next, [
    "minimumCents",
    "payrollChargesPercent",
    "revenueTaxPercent",
    "receivableDays",
    "payableDays",
  ]);
  if (existing && changes.length === 0) return;
  let settingsId = existing?._id;
  if (settingsId) await ctx.db.replace("cashSettings", settingsId, next);
  else settingsId = await ctx.db.insert("cashSettings", next);
  await logAudit(ctx, user, {
    action: existing ? "update" : "create",
    tableName: "cashSettings",
    recordId: settingsId,
    details: "Ajustes do caixa",
    changes,
  });
}

/** O saldo informado mais novo. */
export async function latestBalance(ctx: QueryCtx): Promise<Doc<"cashBalances"> | null> {
  return await ctx.db.query("cashBalances").withIndex("by_day").order("desc").first();
}

/** Informa o saldo de um dia; o mesmo dia de novo corrige o valor. */
export async function saveCashBalance(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { day: string; balanceCents: number }
): Promise<void> {
  if (!isCashDay(input.day)) throw ruleViolation("Informe a data do saldo");
  if (input.day > cashDayOf(Date.now())) {
    throw ruleViolation("O saldo não pode ser de um dia que ainda não chegou");
  }
  if (!Number.isSafeInteger(input.balanceCents)) throw ruleViolation("Informe o saldo");
  const latest = await latestBalance(ctx);
  if (latest && input.day < latest.day) {
    throw ruleViolation("Já existe um saldo mais novo que esse dia");
  }
  const next = {
    day: input.day,
    balanceCents: input.balanceCents,
    createdAt: Date.now(),
    createdByUserId: user._id,
  };
  const existing = latest?.day === input.day ? latest : null;
  if (existing?.balanceCents === input.balanceCents) return;
  let balanceId = existing?._id;
  if (balanceId) await ctx.db.replace("cashBalances", balanceId, next);
  else balanceId = await ctx.db.insert("cashBalances", next);
  await logAudit(ctx, user, {
    action: existing ? "update" : "create",
    tableName: "cashBalances",
    recordId: balanceId,
    details: `Saldo do caixa em ${input.day}`,
    changes: diffFields<Partial<Doc<"cashBalances">>>(existing ?? {}, next, ["balanceCents"]),
  });
}
