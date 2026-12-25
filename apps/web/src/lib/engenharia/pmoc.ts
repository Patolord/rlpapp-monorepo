import type { api } from "@rlpapp/backend/convex/_generated/api";
import { competencesBetween, type PmocResult } from "@rlpapp/shared/manutencao/pmoc";
import type { FunctionReturnType } from "convex/server";

export type PlanDetail = NonNullable<FunctionReturnType<typeof api.maintenancePlans.get>>;
/** O que o relatório imprime do plano e das visitas, no escritório e na página do cliente. */
export type ReportedPlan = NonNullable<FunctionReturnType<typeof api.customerPages.plan>>;
export type ReportedVisit = FunctionReturnType<typeof api.customerPages.planVisits>[number];

export function currentCompetence(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

/** O que foi feito num equipamento: atividade → mês → resultado, e as observações. */
export type EquipmentReport = {
  equipmentId: string;
  label: string;
  environment: string | null;
  activities: Array<{ id: string; label: string; results: Map<string, PmocResult> }>;
  notes: Array<{ competence: string; text: string }>;
};

/**
 * Junta as visitas do período por equipamento. As atividades seguem a ordem do
 * plano. Cada resultado fica com o texto que o técnico conferiu: a atividade que
 * mudou de texto depois sai em outra linha, antes da atual, e a que saiu do
 * plano vem no fim.
 */
export function reportByEquipment(
  activities: PlanDetail["activities"],
  visits: ReportedVisit[]
): EquipmentReport[] {
  const reports = new Map<string, EquipmentReport>();
  for (const { order, checks } of visits) {
    const competence = order.competence;
    if (!competence) continue;
    for (const check of checks) {
      let report = reports.get(check.equipmentId);
      if (!report) {
        report = {
          equipmentId: check.equipmentId,
          label: check.equipmentLabel,
          environment: check.environment,
          activities: activities.map(({ id, label }) => ({ id, label, results: new Map() })),
          notes: [],
        };
        reports.set(check.equipmentId, report);
      }
      for (const result of check.results) {
        let activity = report.activities.find(
          (item) => item.id === result.activityId && item.label === result.label
        );
        if (!activity) {
          activity = { id: result.activityId, label: result.label, results: new Map() };
          const current = activities.find((item) => item.id === result.activityId);
          const position = report.activities.findIndex(
            (item) => item.id === current?.id && item.label === current.label
          );
          report.activities.splice(position < 0 ? report.activities.length : position, 0, activity);
        }
        activity.results.set(competence, result.result);
      }
      if (check.note) report.notes.push({ competence, text: check.note });
    }
  }
  return [...reports.values()].sort((a, b) =>
    a.label.localeCompare(b.label, "pt-BR", { numeric: true })
  );
}

/** Período inicial do relatório: até 12 meses do plano, terminando no mês atual ou no fim dele. */
export function defaultReportPeriod(
  plan: Pick<PlanDetail, "startCompetence" | "endCompetence">,
  current: string
): { from: string; to: string } {
  const latest = current < plan.endCompetence ? current : plan.endCompetence;
  const to = latest < plan.startCompetence ? plan.startCompetence : latest;
  const months = competencesBetween(plan.startCompetence, to);
  return { from: months[Math.max(0, months.length - 12)] ?? to, to };
}
