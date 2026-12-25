import {
  BALANCE_STALE_DAYS,
  CASH_HORIZON_DAYS,
  addCashDays,
  cashDayStart,
  cashDaysBetween,
  isCashDay,
  placeCashDue,
  projectCash,
  type CashMovement,
  type CashWeek,
} from "@rlpapp/shared/financeiro/cashflow";
import { v, type Infer } from "convex/values";
import type { Doc, Id, TableNames } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { ruleViolation } from "../../lib/domainErrors";
import { resolveContractDirection } from "../contracts/rules";
import { isProjectArchived } from "../engineering/projects";
import { cashDirection } from "../../schema/cashflow";
import { readCashEntries } from "./entries";
import { cashItemKind, type CashItem, type CashWindow } from "./items";
import { contractorItems, entryItems, orderItems, standingOrders } from "./payables";
import { payrollItems } from "./payroll";
import { receivableItems } from "./receivables";
import { cashSettingsValidator, latestBalance, readCashSettings } from "./settings";

/**
 * A previsão de caixa: lê medições, OCs, contratos, folha e lançamentos, põe
 * cada valor no dia em que pesa e soma o saldo de hoje até 90 dias.
 */

/** OCs emitidas antes disto e sem parcelas são tidas como pagas. */
const ORDER_LOOKBACK_DAYS = 365;
const PLAN_LOOKBACK_DAYS = ORDER_LOOKBACK_DAYS + CASH_HORIZON_DAYS;
const MAX_ROWS = 4000;
/** Teto da lista de conferência; o total e a contagem são de tudo. */
const MAX_REVIEW = 200;

const nullableString = v.union(v.string(), v.null());
const certainty = v.union(v.literal("dated"), v.literal("estimated"), v.literal("expected"));

const itemFields = {
  kind: cashItemKind,
  sourceId: nullableString,
  direction: cashDirection,
  label: v.string(),
  projectName: nullableString,
  projectSlug: nullableString,
  amountCents: v.number(),
  /** Vencimento marcado ou suposto (`certainty`). */
  dueOn: nullableString,
  certainty,
};

const weekValidator = v.object({
  start: v.string(),
  end: v.string(),
  inCents: v.number(),
  outCents: v.number(),
  expectedCents: v.number(),
  closingCents: v.number(),
  closingWithExpectedCents: v.number(),
  lowCents: v.number(),
  lowWithExpectedCents: v.number(),
  lowDay: v.string(),
  status: v.union(v.literal("ok"), v.literal("depends"), v.literal("short")),
});

/** O que falta para a previsão ficar completa. */
const cashGap = v.union(
  v.literal("minimum"),
  v.literal("charges"),
  v.literal("tax"),
  v.literal("payroll"),
  v.literal("truncated")
);

export const cashForecastValidator = v.object({
  /** Último saldo informado; sem ele, as semanas mostram só o movimento. */
  balance: v.union(
    v.object({ day: v.string(), balanceCents: v.number(), stale: v.boolean() }),
    v.null()
  ),
  settings: cashSettingsValidator,
  /** O saldo informado mais o que se moveu de lá até ontem. */
  openingCents: v.number(),
  points: v.array(v.object({ day: v.string(), cents: v.number(), withExpectedCents: v.number() })),
  weeks: v.array(weekValidator),
  /** Cada valor da previsão, no dia em que pesa. */
  movements: v.array(
    v.object({ ...itemFields, day: v.string(), late: v.boolean(), settled: v.boolean() })
  ),
  /** Devido, mas fora da conta: recebimento atrasado, OC sem confirmação, contrato sem parcelas. */
  review: v.array(v.object(itemFields)),
  reviewCount: v.number(),
  gaps: v.array(cashGap),
});
export type CashForecast = Infer<typeof cashForecastValidator>;

async function readDocs<T extends TableNames>(
  ctx: QueryCtx,
  table: T,
  ids: Iterable<Id<T> | undefined>
): Promise<Map<Id<T>, Doc<T>>> {
  const docs = new Map<Id<T>, Doc<T>>();
  const unique = [...new Set(ids)].filter((id): id is Id<T> => id !== undefined);
  await Promise.all(
    unique.map(async (id) => {
      const doc = await ctx.db.get(table, id);
      if (doc) docs.set(id, doc);
    })
  );
  return docs;
}

async function readItems(ctx: QueryCtx, window: CashWindow) {
  const settings = await readCashSettings(ctx);
  const since = (days: number) => cashDayStart(addCashDays(window.today, -days));
  const [medicoes, contracts, recentOrders, recentPlans, entries] = await Promise.all([
    ctx.db.query("medicoes").order("desc").take(MAX_ROWS),
    ctx.db.query("contracts").order("desc").take(MAX_ROWS),
    ctx.db
      .query("purchaseOrders")
      .withIndex("by_issuedAt", (q) => q.gte("issuedAt", since(ORDER_LOOKBACK_DAYS)))
      .order("desc")
      .take(MAX_ROWS),
    ctx.db
      .query("cashPaymentPlans")
      .withIndex("by_updatedAt", (q) => q.gte("updatedAt", since(PLAN_LOOKBACK_DAYS)))
      .order("desc")
      .take(MAX_ROWS),
    readCashEntries(ctx),
  ]);
  const truncated = [medicoes, contracts, recentOrders, recentPlans].some(
    (rows) => rows.length === MAX_ROWS
  );

  const plans = new Map<string, Doc<"cashPaymentPlans">>(
    recentPlans.map((plan) => [plan.source.id, plan])
  );
  const hires = contracts.filter(
    (contract) => resolveContractDirection(contract) === "contractor_hire"
  );
  // O contrato dura mais que a janela: o plano dele pode ser antigo.
  await Promise.all(
    hires
      .filter((contract) => !plans.has(contract._id))
      .map(async (contract) => {
        const plan = await ctx.db
          .query("cashPaymentPlans")
          .withIndex("by_source_id", (q) => q.eq("source.id", contract._id))
          .unique();
        if (plan) plans.set(contract._id, plan);
      })
  );

  const orders = standingOrders(recentOrders);
  const [projects, suppliers, contractors] = await Promise.all([
    readDocs(
      ctx,
      "projects",
      [...medicoes, ...contracts, ...orders].map((row) => row.projectId)
    ),
    readDocs(
      ctx,
      "suppliers",
      orders.map((order) => order.supplierId)
    ),
    readDocs(
      ctx,
      "contractors",
      hires.map((contract) => contract.contractorId)
    ),
  ]);
  const originOf = (projectId: Id<"projects"> | undefined) => {
    const project = projectId && projects.get(projectId);
    return {
      projectName: project?.name ?? null,
      projectSlug: project ? (project.slug ?? project._id) : null,
    };
  };

  const payroll = await payrollItems(ctx, window, settings.payrollChargesPercent);
  const items: CashItem[] = [
    ...receivableItems(
      {
        medicoes,
        contracts,
        projects,
        directOrders: orders.filter((order) => order.billing === "direct"),
        settings,
      },
      window
    ),
    ...orderItems(orders, plans, settings.payableDays, (order) => ({
      ...originOf(order.projectId),
      supplierName:
        (order.supplierId && suppliers.get(order.supplierId)?.name) ??
        order.supplierNameRaw ??
        "Sem fornecedor",
    })),
    ...contractorItems(
      hires.filter((contract) => {
        const project = contract.projectId && projects.get(contract.projectId);
        return !project || !isProjectArchived(project);
      }),
      plans,
      (contract) => ({
        ...originOf(contract.projectId),
        contractorName:
          (contract.contractorId && contractors.get(contract.contractorId)?.name) ?? "Empreiteiro",
      })
    ),
    ...payroll,
    ...entryItems(entries, window),
  ];

  const gaps: Infer<typeof cashGap>[] = [];
  if (settings.minimumCents === null) gaps.push("minimum");
  if (!payroll.some((item) => item.kind === "payroll")) gaps.push("payroll");
  else if (settings.payrollChargesPercent === null) gaps.push("charges");
  if (settings.revenueTaxPercent === null) gaps.push("tax");
  if (truncated) gaps.push("truncated");
  return { settings, items, gaps };
}

export async function getCashForecast(ctx: QueryCtx, today: string): Promise<CashForecast> {
  if (!isCashDay(today)) throw ruleViolation("Data inválida");
  const balance = await latestBalance(ctx);
  const balanceDay = balance?.day ?? null;
  const window: CashWindow = {
    today,
    knownThrough: balanceDay ?? addCashDays(today, -1),
    end: addCashDays(today, CASH_HORIZON_DAYS),
  };
  const { settings, items, gaps } = await readItems(ctx, window);

  const movements: CashForecast["movements"] = [];
  const review: CashForecast["review"] = [];
  for (const { settledOn, automatic, ...item } of items) {
    if (item.amountCents <= 0) continue;
    const placement =
      item.dueOn === null
        ? ({ place: "review" } as const)
        : placeCashDue({ ...item, dueOn: item.dueOn, settledOn, automatic }, { today, balanceDay });
    if (placement.place === "review") review.push(item);
    else if (placement.place === "day") {
      const { day, late } = placement;
      movements.push({ ...item, day, late, settled: settledOn !== undefined });
    }
  }
  movements.sort((a, b) => a.day.localeCompare(b.day) || b.amountCents - a.amountCents);
  review.sort((a, b) => b.amountCents - a.amountCents);

  return {
    balance: balance && {
      day: balance.day,
      balanceCents: balance.balanceCents,
      stale: cashDaysBetween(balance.day, today) > BALANCE_STALE_DAYS,
    },
    settings,
    ...projectCash({
      today,
      balanceCents: balance?.balanceCents ?? 0,
      minimumCents: settings.minimumCents ?? 0,
      movements: movements satisfies CashMovement[],
    }),
    movements,
    review: review.slice(0, MAX_REVIEW),
    reviewCount: review.length,
    gaps,
  };
}

export const cashAlertValidator = v.union(v.null(), weekValidator);

/** A primeira semana apertada; null quando não há, ou quando falta o saldo. */
export async function getCashAlert(ctx: QueryCtx, today: string): Promise<CashWeek | null> {
  // Sem saldo não há o que avisar: evita ler tudo a cada abertura do painel.
  if (!(await latestBalance(ctx))) return null;
  const { weeks } = await getCashForecast(ctx, today);
  return firstTightWeek(weeks);
}

/** A primeira em que falta dinheiro; sem nenhuma, a primeira que depende das medições previstas. */
export function firstTightWeek(weeks: readonly CashWeek[]): CashWeek | null {
  return (
    weeks.find((week) => week.status === "short") ??
    weeks.find((week) => week.status === "depends") ??
    null
  );
}
