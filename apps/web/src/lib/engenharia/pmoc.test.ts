import { expect, test } from "vitest";

import { defaultReportPeriod, reportByEquipment, type PlanReportVisit } from "./pmoc";

test("período do relatório: últimos 12 meses do plano, sem sair da vigência", () => {
  const plan = { startCompetence: "2025-01", endCompetence: "2026-12" };
  expect(defaultReportPeriod(plan, "2026-06")).toEqual({ from: "2025-07", to: "2026-06" });
  expect(defaultReportPeriod(plan, "2027-06")).toEqual({ from: "2026-01", to: "2026-12" });
  expect(defaultReportPeriod(plan, "2024-06")).toEqual({ from: "2025-01", to: "2025-01" });
});

test("junta os meses por equipamento e mantém atividade que saiu do plano", () => {
  const visit = (competence: string, activityId: string, label: string) =>
    ({
      order: { competence },
      checks: [
        {
          equipmentId: "e1",
          equipmentLabel: "AC-01",
          environment: null,
          results: [{ activityId, label, result: "yes" }],
          note: competence === "2026-02" ? "Trocar filtro" : null,
        },
      ],
    }) as unknown as PlanReportVisit;
  const [report] = reportByEquipment(
    [{ id: "a1", label: "Filtros", frequency: "monthly" }],
    [visit("2026-01", "a1", "Filtros"), visit("2026-02", "velha", "Antiga")]
  );
  expect(report?.activities.map((activity) => [activity.id, [...activity.results.keys()]])).toEqual(
    [
      ["a1", ["2026-01"]],
      ["velha", ["2026-02"]],
    ]
  );
  expect(report?.notes).toEqual([{ competence: "2026-02", text: "Trocar filtro" }]);
});

test("atividade com o texto alterado no plano: o mês antigo mantém o que foi conferido", () => {
  const visit = (competence: string, label: string) =>
    ({
      order: { competence },
      checks: [
        {
          equipmentId: "e1",
          equipmentLabel: "AC-01",
          environment: null,
          results: [{ activityId: "a1", label, result: "yes" }],
          note: null,
        },
      ],
    }) as unknown as PlanReportVisit;
  const [report] = reportByEquipment(
    [
      { id: "a0", label: "Medir corrente", frequency: "monthly" },
      { id: "a1", label: "Limpeza do dreno", frequency: "monthly" },
    ],
    [visit("2026-01", "Limpeza do filtro"), visit("2026-02", "Limpeza do dreno")]
  );
  expect(
    report?.activities.map((activity) => [activity.label, [...activity.results.keys()]])
  ).toEqual([
    ["Medir corrente", []],
    ["Limpeza do filtro", ["2026-01"]],
    ["Limpeza do dreno", ["2026-02"]],
  ]);
});
