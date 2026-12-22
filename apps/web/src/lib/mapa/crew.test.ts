import { describe, expect, it } from "vitest";

import { withLivePositions, type LiveLocationRow } from "@/lib/rh/live-location";

import { countByStatus, crewByObra, crewInService, isLocated, type CrewMember } from "./crew";

function person(overrides: Partial<CrewMember> & { name: string }): CrewMember {
  return {
    userId: overrides.name as CrewMember["userId"],
    status: "on_site",
    since: 1_700_000_000_000,
    projectId: null,
    projectName: null,
    locationExact: false,
    latitude: -23.56,
    longitude: -46.65,
    live: null,
    ...overrides,
  };
}

const OBRA_A = "obra-a" as NonNullable<CrewMember["projectId"]>;
const OBRA_B = "obra-b" as NonNullable<CrewMember["projectId"]>;

const ROSTER: CrewMember[] = [
  person({ name: "Zeca", status: "on_site", projectId: OBRA_A, locationExact: true }),
  person({ name: "Bruna", status: "lunch", projectId: OBRA_A, locationExact: true }),
  person({ name: "Caio", status: "away", projectId: OBRA_B }),
  person({ name: "Ana", status: "on_site" }),
  person({ name: "Davi", status: "left", projectId: OBRA_A, locationExact: true }),
  person({ name: "Eva", status: "absent", since: null, latitude: null, longitude: null }),
  person({ name: "Álvaro", status: "on_site", latitude: null, longitude: null }),
];

describe("crewInService", () => {
  it("deixa de fora quem encerrou o dia e quem não bateu ponto", () => {
    const names = crewInService(ROSTER).map((p) => p.name);
    expect(names).not.toContain("Davi");
    expect(names).not.toContain("Eva");
    expect(names).toHaveLength(5);
  });

  it("ordena por status (na obra, almoço, saiu) e depois por nome, sem se perder nos acentos", () => {
    expect(crewInService(ROSTER).map((p) => p.name)).toEqual([
      "Álvaro",
      "Ana",
      "Zeca",
      "Bruna",
      "Caio",
    ]);
  });

  it("não altera a lista recebida", () => {
    const before = ROSTER.map((p) => p.name);
    crewInService(ROSTER);
    expect(ROSTER.map((p) => p.name)).toEqual(before);
  });
});

describe("isLocated", () => {
  it("só entra no mapa quem tem a posição da última marcação", () => {
    const located = crewInService(ROSTER).filter(isLocated);
    expect(located.map((p) => p.name)).toEqual(["Ana", "Zeca", "Bruna", "Caio"]);
  });

  it("entra no mapa quem bateu o ponto sem GPS mas tem posição em tempo real", () => {
    const merged = withLivePositions(crewInService(ROSTER), [
      {
        userId: "Álvaro" as LiveLocationRow["userId"],
        latitude: -23.5,
        longitude: -46.6,
        accuracyMeters: null,
        capturedAt: 1_700_000_600_000,
        startedAt: 1_700_000_000_000,
      },
    ]);
    expect(merged.filter(isLocated).map((p) => p.name)).toEqual([
      "Álvaro",
      "Ana",
      "Zeca",
      "Bruna",
      "Caio",
    ]);
    // A obra continua sendo a da última marcação, não a da posição nova.
    expect(crewByObra(merged).get(OBRA_A)?.map((p) => p.name)).toEqual(["Zeca", "Bruna"]);
  });

  it("não aceita só uma das coordenadas, mas aceita zero", () => {
    expect(isLocated(person({ name: "Meia", longitude: null }))).toBe(false);
    expect(isLocated(person({ name: "Zero", latitude: 0, longitude: 0 }))).toBe(true);
  });
});

describe("countByStatus", () => {
  it("conta quem está em serviço em cada status", () => {
    expect(countByStatus(crewInService(ROSTER))).toEqual({ on_site: 3, lunch: 1, away: 1 });
  });

  it("ignora quem não está em serviço e zera sem ninguém", () => {
    expect(countByStatus(ROSTER)).toEqual({ on_site: 3, lunch: 1, away: 1 });
    expect(countByStatus([])).toEqual({ on_site: 0, lunch: 0, away: 0 });
  });
});

describe("crewByObra", () => {
  it("agrupa pela obra da última marcação e ignora quem está sem obra", () => {
    const byObra = crewByObra(crewInService(ROSTER));
    expect(byObra.get(OBRA_A)?.map((p) => p.name)).toEqual(["Zeca", "Bruna"]);
    expect(byObra.get(OBRA_B)?.map((p) => p.name)).toEqual(["Caio"]);
    expect(byObra.size).toBe(2);
  });
});
