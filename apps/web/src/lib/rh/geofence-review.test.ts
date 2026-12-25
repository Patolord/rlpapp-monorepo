import { describe, expect, test } from "vitest";

import { geofenceNotes, geofenceReviewQueue, missingGeofenceReason, type Worksite } from "./geofence-review";

const suggestion = {
  latitude: -23.5,
  longitude: -46.6,
  radiusMeters: 150,
  source: "geocoded" as const,
  approximate: false,
};

function worksite(name: string, patch: Partial<Worksite> = {}): Worksite {
  return {
    projectId: name as Worksite["projectId"],
    name,
    address: "Rua Um, 10",
    status: "in_progress",
    geofence: null,
    suggestion,
    overlaps: [],
    ...patch,
  };
}

describe("conferência das cercas sugeridas", () => {
  test("em andamento primeiro, endereço exato antes do aproximado", () => {
    const queue = geofenceReviewQueue([
      worksite("Planejada", { status: "planning" }),
      worksite("Só a rua", { suggestion: { ...suggestion, approximate: true } }),
      worksite("Sem sugestão", { suggestion: null }),
      worksite("Beta"),
      worksite("Alfa"),
    ]);
    expect(queue.map((w) => w.name)).toEqual(["Alfa", "Beta", "Só a rua", "Planejada"]);
  });

  test("diz por que a obra não tem sugestão", () => {
    const none = { suggestion: null };
    expect(missingGeofenceReason(worksite("a"))).toBeNull();
    expect(missingGeofenceReason(worksite("a", none))).toBe("endereço não localizado");
    expect(missingGeofenceReason(worksite("a", { ...none, address: null }))).toBe("sem endereço");
    expect(missingGeofenceReason(worksite("a", { ...none, status: "completed" }))).toBe(
      "obra concluída"
    );
  });

  test("avisa do endereço aproximado e da obra no mesmo lugar", () => {
    const notes = geofenceNotes(
      worksite("a", { suggestion: { ...suggestion, approximate: true }, overlaps: ["Torre B"] })
    );
    expect(notes[0]).toContain("só até a rua");
    expect(notes[1]).toContain("No mesmo lugar que Torre B");
  });
});
