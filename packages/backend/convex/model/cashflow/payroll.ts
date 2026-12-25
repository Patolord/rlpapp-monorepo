import {
  addCashMonths,
  cashDayInMonth,
  cashDayOf,
  cashMonthLabel,
  cashMonthOf,
} from "@rlpapp/shared/financeiro/cashflow";
import { entersPayroll } from "@rlpapp/shared/rh/employeeDocuments";
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { DEFAULT_PAYMENT_DAY } from "../hr/payroll";
import type { CashItem, CashWindow } from "./items";

/**
 * A folha no caixa, sempre como total: a previsão nunca leva nome nem salário de
 * ninguém. O mês que ainda não foi aberto repete o último, sem o 13º.
 */

/** Dia em que os encargos do mês (INSS e FGTS) vencem. */
const CHARGES_DUE_DAY = 20;
/** Prazos legais das duas parcelas do 13º. */
const THIRTEENTH = [
  { month: 11, day: 30, field: "thirteenthFirstCents", label: "1ª parcela do 13º" },
  { month: 12, day: 20, field: "thirteenthSecondCents", label: "2ª parcela do 13º" },
] as const;
const MAX_RUNS = 36;

type RunTotals = {
  month: string;
  paymentDay: number;
  /** Tudo o que é pago no mês, com pensões. */
  totalCents: number;
  /** A parte já marcada como paga, por dia. */
  paidByDay: Map<string, number>;
  salaryCents: number;
  thirteenthFirstCents: number;
  thirteenthSecondCents: number;
};

async function readRun(
  ctx: QueryCtx,
  run: Doc<"payrollRuns">
): Promise<RunTotals> {
  const [lines, alimonies] = await Promise.all([
    ctx.db
      .query("payrollLines")
      .withIndex("by_run", (q) => q.eq("runId", run._id))
      .collect(),
    ctx.db
      .query("payrollAlimonyLines")
      .withIndex("by_run", (q) => q.eq("runId", run._id))
      .collect(),
  ]);
  const totals: RunTotals = {
    month: `${run.year}-${String(run.paymentMonth).padStart(2, "0")}`,
    paymentDay: run.paymentDay,
    totalCents: 0,
    paidByDay: new Map(),
    salaryCents: 0,
    thirteenthFirstCents: 0,
    thirteenthSecondCents: 0,
  };
  const payments = [
    ...lines.map((line) => ({ ...line, cents: line.totalPaymentCents })),
    ...alimonies.map((line) => ({ ...line, cents: line.amountCents })),
  ];
  for (const { paid, paidAt, cents } of payments) {
    totals.totalCents += cents;
    if (!paid || paidAt === undefined) continue;
    const day = cashDayOf(paidAt);
    totals.paidByDay.set(day, (totals.paidByDay.get(day) ?? 0) + cents);
  }
  for (const line of lines) {
    totals.salaryCents += line.baseSalaryCents;
    totals.thirteenthFirstCents += line.thirteenthFirstCents;
    totals.thirteenthSecondCents += line.thirteenthSecondCents;
  }
  return totals;
}

function sumPaid(run: RunTotals): number {
  return [...run.paidByDay.values()].reduce((total, cents) => total + cents, 0);
}

/** Sem folha nenhuma no app: a soma dos salários de quem é CLT. */
async function salariesOnly(ctx: QueryCtx): Promise<number> {
  const employees = await ctx.db
    .query("employees")
    .withIndex("by_status", (q) => q.eq("status", "active"))
    .collect();
  return employees
    .filter((employee) => !employee.archivedAt && entersPayroll(employee.employmentType))
    .reduce((total, employee) => total + employee.baseSalaryCents, 0);
}

export async function payrollItems(
  ctx: QueryCtx,
  window: CashWindow,
  chargesPercent: number | null
): Promise<CashItem[]> {
  const stored = await ctx.db
    .query("payrollRuns")
    .withIndex("by_year_and_payment_month")
    .order("desc")
    .take(MAX_RUNS);
  const firstMonth = cashMonthOf(window.knownThrough);
  // As folhas da previsão e a última antes dela, que serve de base para os meses sem folha.
  const runs = new Map<string, RunTotals>();
  let base: RunTotals | null = null;
  for (const run of stored) {
    const totals = await readRun(ctx, run);
    if (totals.totalCents <= 0) continue;
    runs.set(totals.month, totals);
    if (totals.month < firstMonth) {
      base = totals;
      break;
    }
  }
  if (runs.size === 0) {
    const salaryCents = await salariesOnly(ctx);
    if (salaryCents <= 0) return [];
    base = {
      month: "",
      paymentDay: DEFAULT_PAYMENT_DAY,
      totalCents: salaryCents,
      paidByDay: new Map(),
      salaryCents,
      thirteenthFirstCents: 0,
      thirteenthSecondCents: 0,
    };
  }

  const items: CashItem[] = [];
  const push = (
    item: Pick<CashItem, "kind" | "label" | "amountCents" | "certainty" | "settledOn"> & {
      dueOn: string;
    }
  ) => {
    if (item.amountCents <= 0) return;
    items.push({
      ...item,
      sourceId: null,
      direction: "out",
      projectName: null,
      projectSlug: null,
      automatic: true,
    });
  };
  // O que foi pago pesa no dia do pagamento, também da folha do mês anterior.
  for (const run of runs.values()) {
    for (const [day, cents] of run.paidByDay) {
      push({
        kind: "payroll",
        label: `Folha de ${cashMonthLabel(run.month)}, paga`,
        amountCents: cents,
        dueOn: day,
        settledOn: day,
        certainty: "dated",
      });
    }
  }
  for (let month = firstMonth; month <= cashMonthOf(window.end); month = addCashMonths(month, 1)) {
    const run = runs.get(month);
    if (run) base = run;
    // A primeira folha aberta ainda está por vir: nada a repetir antes dela.
    if (!base) continue;
    push({
      kind: "payroll",
      label: run ? `Folha de ${cashMonthLabel(month)}` : `Folha de ${cashMonthLabel(month)} (estimada)`,
      amountCents: run
        ? run.totalCents - sumPaid(run)
        : base.totalCents - base.thirteenthFirstCents - base.thirteenthSecondCents,
      dueOn: cashDayInMonth(month, base.paymentDay),
      certainty: run ? "dated" : "estimated",
    });
    if (chargesPercent !== null) {
      push({
        kind: "payroll_charges",
        label: `Encargos da folha de ${cashMonthLabel(month)}`,
        amountCents: Math.round((base.salaryCents * chargesPercent) / 100),
        dueOn: cashDayInMonth(month, CHARGES_DUE_DAY),
        certainty: "estimated",
      });
    }
    for (const part of THIRTEENTH) {
      // Já lançado na folha do mês: está no total dela.
      if (Number(month.slice(5)) !== part.month || (run && run[part.field] > 0)) continue;
      push({
        kind: "payroll",
        label: part.label,
        amountCents: Math.round(base.salaryCents / 2),
        dueOn: cashDayInMonth(month, part.day),
        certainty: "estimated",
      });
    }
  }
  return items;
}
