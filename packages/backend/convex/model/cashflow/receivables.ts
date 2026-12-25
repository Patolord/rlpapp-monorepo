import {
  addCashDays,
  addCashMonths,
  cashDayInMonth,
  cashDayOf,
  cashMonthLabel,
  cashMonthOf,
} from "@rlpapp/shared/financeiro/cashflow";
import type { Doc, Id } from "../../_generated/dataModel";
import { isContractEligibleForMeasurement } from "../contracts/rules";
import { isProjectArchived } from "../engineering/projects";
import type { CashItem, CashWindow } from "./items";
import type { CashSettings } from "./settings";

/** O que entra pelas medições, o imposto delas e a previsão das próximas. */

/** O ritmo de medição sai destes dias, divididos por três meses. */
const PACE_DAYS = 90;
const PACE_MONTHS = 3;
/** Dia do mês seguinte em que o imposto sobre o faturamento vence. */
const TAX_DUE_DAY = 20;

type Medicao = Doc<"medicoes">;
type Contract = Doc<"contracts">;

/** O que a RLP recebe: a medição menos a retenção e o material faturado direto. */
export function medicaoNetCents(medicao: Medicao, contract: Contract | undefined): number {
  const retention =
    medicao.retentionCents ??
    Math.round((medicao.amountCents * (contract?.retentionPercent ?? 0)) / 100);
  return Math.max(0, medicao.amountCents - retention - (medicao.directBillingCents ?? 0));
}

function invoicedCents(medicao: Medicao): number {
  return Math.max(0, medicao.amountCents - (medicao.directBillingCents ?? 0));
}

function groupByProject<T extends { projectId?: Id<"projects"> }>(rows: readonly T[]) {
  const groups = new Map<Id<"projects">, T[]>();
  for (const row of rows) {
    if (!row.projectId) continue;
    const group = groups.get(row.projectId);
    if (group) group.push(row);
    else groups.set(row.projectId, [row]);
  }
  return groups;
}

export function receivableItems(
  input: {
    medicoes: readonly Medicao[];
    contracts: readonly Contract[];
    projects: ReadonlyMap<Id<"projects">, Doc<"projects">>;
    /** Material faturado direto que nenhuma medição contou: é do contrato, mas a RLP não vai medir. */
    directBilledCents: ReadonlyMap<Id<"projects">, number>;
    settings: CashSettings;
  },
  window: CashWindow
): CashItem[] {
  const { settings } = input;
  const contracts = new Map(input.contracts.map((contract) => [contract._id, contract]));
  const items: CashItem[] = [];
  const taxable = { certain: new Map<string, number>(), expected: new Map<string, number>() };
  const addTaxable = (kind: keyof typeof taxable, month: string, cents: number) =>
    taxable[kind].set(month, (taxable[kind].get(month) ?? 0) + cents);
  const originOf = (projectId: Id<"projects">) => {
    const project = input.projects.get(projectId);
    return { projectName: project?.name ?? null, projectSlug: project?.slug ?? projectId };
  };

  for (const medicao of input.medicoes) {
    const amountCents = medicaoNetCents(medicao, contracts.get(medicao.contractId));
    const base = {
      sourceId: medicao._id,
      direction: "in" as const,
      label: `Medição ${medicao.sequence}`,
      ...originOf(medicao.projectId),
    };
    if (medicao.status === "rascunho") {
      const measuredOn = cashDayOf(medicao.referenceDate);
      const from = measuredOn > window.today ? measuredOn : window.today;
      const assumed = addCashDays(from, settings.receivableDays);
      const due = medicao.dueDate === undefined ? assumed : cashDayOf(medicao.dueDate);
      items.push({
        ...base,
        kind: "medicao_expected",
        label: `${base.label}, em rascunho`,
        amountCents,
        dueOn: due >= window.today ? due : assumed,
        certainty: "expected",
      });
      addTaxable("expected", cashMonthOf(from), invoicedCents(medicao));
      continue;
    }
    const invoicedOn = cashDayOf(
      medicao.invoiceIssuedAt ?? medicao.approvedAt ?? medicao.referenceDate
    );
    addTaxable("certain", cashMonthOf(invoicedOn), invoicedCents(medicao));
    const received = medicao.status === "paga";
    items.push({
      ...base,
      kind: "medicao",
      amountCents: received ? (medicao.receivedCents ?? amountCents) : amountCents,
      dueOn:
        medicao.dueDate === undefined
          ? addCashDays(invoicedOn, settings.receivableDays)
          : cashDayOf(medicao.dueDate),
      certainty: medicao.dueDate === undefined ? "estimated" : "dated",
      settledOn: received
        ? cashDayOf(medicao.receivedAt ?? medicao.paidAt ?? medicao.createdAt)
        : undefined,
    });
  }

  const contractsByProject = groupByProject(input.contracts.filter(isContractEligibleForMeasurement));
  const medicoesByProject = groupByProject(input.medicoes);
  for (const [projectId, projectContracts] of contractsByProject) {
    const project = input.projects.get(projectId);
    if (!project || isProjectArchived(project)) continue;
    if (project.status === "completed" || project.status === "paused") continue;
    const medicoes = medicoesByProject.get(projectId) ?? [];
    for (const next of futureMedicoes(
      { contracts: projectContracts, medicoes, directBilledCents: input.directBilledCents.get(projectId) ?? 0 },
      window,
      settings.receivableDays
    )) {
      items.push({
        kind: "medicao_expected",
        sourceId: null,
        direction: "in",
        label: `Medição prevista de ${cashMonthLabel(cashMonthOf(next.measuredOn))}`,
        ...originOf(projectId),
        amountCents: next.netCents,
        dueOn: next.dueOn,
        certainty: "expected",
      });
      addTaxable("expected", cashMonthOf(next.measuredOn), next.invoicedCents);
    }
  }

  if (settings.revenueTaxPercent !== null) {
    for (const kind of ["certain", "expected"] as const) {
      for (const [month, cents] of taxable[kind]) {
        items.push({
          kind: "revenue_tax",
          sourceId: null,
          direction: "out",
          label:
            kind === "certain"
              ? `Imposto sobre o faturamento de ${cashMonthLabel(month)}`
              : `Imposto das medições previstas de ${cashMonthLabel(month)}`,
          projectName: null,
          projectSlug: null,
          amountCents: Math.round((cents * settings.revenueTaxPercent) / 100),
          dueOn: cashDayInMonth(addCashMonths(month, 1), TAX_DUE_DAY),
          certainty: kind === "certain" ? "estimated" : "expected",
          automatic: true,
        });
      }
    }
  }
  return items;
}

/** Medida nos últimos 90 dias. A de data futura já é um valor previsto, não ritmo. */
function setsPace(medicao: Medicao, today: string): boolean {
  const measuredOn = cashDayOf(medicao.referenceDate);
  return measuredOn > addCashDays(today, -PACE_DAYS) && measuredOn <= today;
}

/** As obras que podem ganhar medição prevista. */
export function projectsWithPace(
  medicoes: readonly Medicao[],
  today: string
): Id<"projects">[] {
  const paced = medicoes.filter((medicao) => setsPace(medicao, today));
  return [...new Set(paced.map((medicao) => medicao.projectId))];
}

/**
 * As próximas medições de uma obra, uma no fim de cada mês que ainda não tem a
 * sua: a média mensal do que ela mediu nos últimos 90 dias, até acabar o saldo
 * do contrato. Obra que não mediu nada nesse tempo não ganha previsão.
 */
function futureMedicoes(
  project: {
    contracts: readonly Contract[];
    medicoes: readonly Medicao[];
    directBilledCents: number;
  },
  window: CashWindow,
  receivableDays: number
): { measuredOn: string; dueOn: string; netCents: number; invoicedCents: number }[] {
  const contracts = new Map(project.contracts.map((contract) => [contract._id, contract]));
  const recent = project.medicoes.filter((medicao) => setsPace(medicao, window.today));
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const recentCents = sum(recent.map((medicao) => medicao.amountCents));
  if (recentCents <= 0) return [];
  const netShare =
    sum(recent.map((medicao) => medicaoNetCents(medicao, contracts.get(medicao.contractId)))) /
    recentCents;
  const invoicedShare = sum(recent.map(invoicedCents)) / recentCents;

  let remaining =
    sum(project.contracts.map((contract) => contract.valueCents)) -
    sum(project.medicoes.map((medicao) => medicao.amountCents)) -
    project.directBilledCents;

  const measuredMonths = new Set(
    project.medicoes.map((medicao) => cashMonthOf(cashDayOf(medicao.referenceDate)))
  );
  const pace = Math.round(recentCents / PACE_MONTHS);
  const result = [];
  for (let month = cashMonthOf(window.today); remaining > 0; month = addCashMonths(month, 1)) {
    const measuredOn = cashDayInMonth(month, 31);
    const dueOn = addCashDays(measuredOn, receivableDays);
    if (measuredOn > window.end) break;
    if (measuredMonths.has(month)) continue;
    const amountCents = Math.min(pace, remaining);
    remaining -= amountCents;
    result.push({
      measuredOn,
      dueOn,
      netCents: Math.round(amountCents * netShare),
      invoicedCents: Math.round(amountCents * invoicedShare),
    });
  }
  return result;
}
