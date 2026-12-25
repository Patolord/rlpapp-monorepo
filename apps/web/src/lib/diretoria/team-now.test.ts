import { expect, test } from "vitest";

import { sumMoney } from "./money";
import { groupTeam, type TeamPerson } from "./team-now";

function person(name: string, status: TeamPerson["status"], obra: string | null = null) {
  return { userId: name, name, status, projectId: obra, projectName: obra } as TeamPerson;
}

test("obras da mais cheia para a mais vazia, depois quem não está em uma", () => {
  const groups = groupTeam([
    person("Vera", "absent"),
    person("Beto", "on_site", "Mirante"),
    person("Caio", "lunch", "Aurora"),
    person("Dora", "on_site", "Aurora"),
    person("Enzo", "on_site"),
    person("Fábio", "left", "Aurora"),
  ]);
  expect(groups.map((group) => [group.title, group.people.map((p) => p.name)])).toEqual([
    ["Aurora", ["Dora", "Caio"]],
    ["Mirante", ["Beto"]],
    ["Fora de uma obra", ["Enzo"]],
    ["Ainda não bateram ponto", ["Vera"]],
    ["Já encerraram o dia", ["Fábio"]],
  ]);
});

test("soma as medições sem contar duas vezes as aprovadas e as pagas", () => {
  expect(
    sumMoney([
      { contractTotalCents: 1000, medidoCents: 600, directBilledCents: 150, aprovadoCents: 200, pagoCents: 300 },
      // Medido acima do contrato: não falta nada, e não desconta das outras obras.
      { contractTotalCents: 100, medidoCents: 150, directBilledCents: 0, aprovadoCents: 0, pagoCents: 150 },
    ])
  ).toEqual({
    contractCents: 1100,
    receivedCents: 450,
    toReceiveCents: 200,
    awaitingApprovalCents: 100,
    directBilledCents: 150,
    toMeasureCents: 250,
  });
});
