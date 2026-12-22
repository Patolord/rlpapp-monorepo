import { describe, expect, test } from "vitest";

import {
  deadlineLabel,
  obraRows,
  visitsByTechnician,
  type ObraListItem,
  type ProjectTeams,
} from "./engineering-home";
import type { ServiceOrderRow } from "./service-orders";

function obra(name: string, endDate: string | null, fields: Partial<ObraListItem> = {}) {
  return {
    _id: name,
    name,
    status: "in_progress",
    endDate: endDate ? Date.parse(`${endDate}T12:00:00Z`) : null,
    totalItems: 10,
    installedItems: 5,
    ...fields,
  } as ObraListItem;
}

describe("obraRows", () => {
  const rows = obraRows(
    [
      obra("Sem prazo", null, { totalItems: 0, installedItems: 0 }),
      obra("Folgada", "2027-01-15"),
      obra("Hoje", "2026-12-22"),
      obra("Atrasada", "2026-12-18"),
      obra("Pronta", "2026-12-10", { installedItems: 10 }),
      obra("Concluída", "2026-12-01", { status: "completed" }),
    ],
    {
      projects: [{ projectId: "Hoje", technicians: [{ _id: "ana", name: "Ana" }] }],
      unassigned: [],
    } as unknown as ProjectTeams,
    "2026-12-22"
  );

  test("a atrasada primeiro, depois a de prazo mais perto; a concluída fica de fora", () => {
    expect(rows.map((row) => [row.obra.name, deadlineLabel(row)])).toEqual([
      ["Atrasada", "Atrasada 4 dias"],
      ["Pronta", "Prazo encerrado"],
      ["Hoje", "Entrega hoje"],
      ["Folgada", "Em 24 dias"],
      ["Sem prazo", "Sem prazo"],
    ]);
  });

  test("traz a equipe e o avanço, que não existe sem equipamento planejado", () => {
    expect(rows.find((row) => row.obra.name === "Hoje")?.team).toEqual([
      { _id: "ana", name: "Ana" },
    ]);
    expect(rows.map((row) => row.percent)).toEqual([50, 100, 50, 50, null]);
  });
});

test("visitas por técnico, na ordem do dia, sem as canceladas", () => {
  const visit = (_id: string, technician: string | null, date: number, status = "scheduled") =>
    ({ _id, technicianId: technician, technicianName: technician, date, status }) as unknown as ServiceOrderRow;
  const groups = visitsByTechnician([
    visit("3", "Bia", 30),
    visit("1", "Bia", 10),
    visit("2", "Ana", 20),
    visit("x", "Ana", 5, "canceled"),
    visit("4", null, 40),
  ]);
  expect(groups.map((group) => [group.name, group.visits.map((v) => v._id)])).toEqual([
    ["Sem técnico", ["4"]],
    ["Ana", ["2"]],
    ["Bia", ["1", "3"]],
  ]);
});
