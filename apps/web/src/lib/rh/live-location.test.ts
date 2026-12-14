import { LIVE_LOCATION_STALE_MS } from "@rlpapp/shared/rh/liveLocation";
import { describe, expect, it } from "vitest";

import {
  describePosition,
  noticeStateLabel,
  positionLine,
  withLivePositions,
  type LiveLocationRow,
} from "./live-location";
import type { LiveStatus } from "./time-clock";

// 14/12/2026 08:02 em Brasília.
const PUNCH = Date.UTC(2026, 11, 14, 11, 2);
const MINUTE = 60_000;

type Person = {
  userId: string;
  name: string;
  status: LiveStatus;
  since: number | null;
  latitude: number | null;
  longitude: number | null;
};

function person(name: string, overrides: Partial<Person> = {}): Person {
  return {
    userId: name,
    name,
    status: "on_site",
    since: PUNCH,
    latitude: -23.56,
    longitude: -46.65,
    ...overrides,
  };
}

function row(userId: string, overrides: Partial<LiveLocationRow> = {}): LiveLocationRow {
  return {
    userId: userId as LiveLocationRow["userId"],
    latitude: -23.5,
    longitude: -46.6,
    accuracyMeters: 12,
    capturedAt: PUNCH + 30 * MINUTE,
    startedAt: PUNCH,
    ...overrides,
  };
}

describe("withLivePositions", () => {
  it("leva para a posição em tempo real quem tem uma e deixa os demais na última marcação", () => {
    const [ana, bia] = withLivePositions([person("Ana"), person("Bia")], [row("Ana")]);
    expect(ana).toMatchObject({
      latitude: -23.5,
      longitude: -46.6,
      live: { capturedAt: PUNCH + 30 * MINUTE, accuracyMeters: 12 },
    });
    expect(bia).toMatchObject({ latitude: -23.56, longitude: -46.65, live: null });
  });

  it("põe no mapa quem bateu o ponto sem GPS mas compartilha a localização", () => {
    const [ana] = withLivePositions(
      [person("Ana", { latitude: null, longitude: null })],
      [row("Ana")]
    );
    expect(ana).toMatchObject({ latitude: -23.5, longitude: -46.6 });
    expect(ana?.live).not.toBeNull();
  });

  it("ignora a posição de quem não está trabalhando (almoço, saída, dia encerrado)", () => {
    const statuses: LiveStatus[] = ["lunch", "away", "left", "absent"];
    const people = statuses.map((status) => person(status, { status }));
    const merged = withLivePositions(
      people,
      statuses.map((status) => row(status))
    );
    for (const mergedPerson of merged) {
      expect(mergedPerson).toMatchObject({ latitude: -23.56, longitude: -46.65, live: null });
    }
  });

  it("fica com a leitura mais recente se a pessoa vier repetida", () => {
    const [ana] = withLivePositions(
      [person("Ana")],
      [
        row("Ana", { capturedAt: PUNCH + 40 * MINUTE, latitude: -23.1 }),
        row("Ana", { capturedAt: PUNCH + 10 * MINUTE, latitude: -23.9 }),
      ]
    );
    expect(ana).toMatchObject({ latitude: -23.1, live: { capturedAt: PUNCH + 40 * MINUTE } });
  });

  it("não inventa pessoa a partir de uma posição sem dono na lista e não altera a entrada", () => {
    const people = [person("Ana")];
    const merged = withLivePositions(people, [row("Fantasma")]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.live).toBeNull();
    expect(people[0]).not.toHaveProperty("live");
  });
});

describe("describePosition", () => {
  const live = { capturedAt: PUNCH + 30 * MINUTE, accuracyMeters: 12.4 };
  const located = { latitude: -23.5, longitude: -46.6, since: PUNCH };

  it("diz há quanto tempo é a posição em tempo real e a precisão", () => {
    const description = describePosition({ ...located, live }, live.capturedAt + 3 * MINUTE);
    expect(description).toEqual({
      source: "live",
      age: "fresh",
      label: "Posição há 3 min",
      accuracy: "precisão de 12 m",
    });
    expect(positionLine(description!)).toBe("Posição há 3 min · precisão de 12 m");
  });

  it("acabou de chegar: posição agora, mesmo com o relógio do aparelho adiantado", () => {
    expect(describePosition({ ...located, live }, live.capturedAt + 20_000)?.label).toBe(
      "Posição agora"
    );
    expect(describePosition({ ...located, live }, live.capturedAt - 90_000)?.label).toBe(
      "Posição agora"
    );
  });

  it("marca como antiga a posição sem envio há mais que o limite", () => {
    const atLimit = describePosition({ ...located, live }, live.capturedAt + LIVE_LOCATION_STALE_MS);
    expect(atLimit).toMatchObject({ age: "fresh", label: "Posição há 15 min" });
    const past = describePosition(
      { ...located, live },
      live.capturedAt + LIVE_LOCATION_STALE_MS + 7 * MINUTE
    );
    expect(past).toMatchObject({ age: "stale", label: "Posição antiga, há 22 min" });
  });

  it("omite a precisão que o aparelho não informou e arredonda as demais", () => {
    const at = live.capturedAt + MINUTE;
    const describeWith = (accuracyMeters: number | null) =>
      describePosition({ ...located, live: { ...live, accuracyMeters } }, at);
    expect(describeWith(null)).toMatchObject({ accuracy: null });
    expect(positionLine(describeWith(null)!)).toBe("Posição há 1 min");
    expect(describeWith(0.3)).toMatchObject({ accuracy: "precisão de 1 m" });
    expect(describeWith(1540)).toMatchObject({ accuracy: "precisão de 1,5 km" });
  });

  it("sem posição em tempo real, deixa claro que é a da última marcação (horário de Brasília)", () => {
    const description = describePosition({ ...located, live: null }, PUNCH + 4 * 60 * MINUTE);
    expect(description).toEqual({ source: "punch", label: "Última marcação às 08:02" });
    expect(positionLine(description!)).toBe("Última marcação às 08:02");
  });

  it("não descreve quem não tem posição nenhuma", () => {
    expect(
      describePosition({ latitude: null, longitude: null, since: PUNCH, live: null }, PUNCH)
    ).toBeNull();
  });
});

describe("noticeStateLabel", () => {
  it("mostra a data da ciência no dia de Brasília", () => {
    // 15/12 01:30 UTC ainda é 14/12 em Brasília.
    expect(noticeStateLabel(Date.UTC(2026, 11, 15, 1, 30))).toBe("Ciente em 14/12/2026");
  });

  it("avisa que falta a ciência", () => {
    expect(noticeStateLabel(null)).toBe("Aguardando ciência no app");
  });
});
