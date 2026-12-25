import { expect, test } from "vitest";

import { dayRange, technicianRoutes, type DayStop } from "./day-routes";

const NINE = new Date(2027, 0, 11, 9).getTime();

const stop = (id: string, km: number, technician: string | null, extra: Partial<DayStop> = {}) =>
  ({
    _id: id,
    status: "scheduled",
    technicianId: technician,
    technicianName: technician,
    address: `Rua ${id}`,
    date: NINE,
    fixedTime: false,
    position: { lat: -23.5 + km / 111, lng: -46.6 },
    ...extra,
  }) as DayStop;

test("uma rota por técnico, continuando do que ele já fez; sem técnico no fim", () => {
  const routes = technicianRoutes([
    stop("x", 1, null),
    stop("a", 0, "Bruno"),
    stop("b", 5, "Bruno"),
    stop("feita", 9, "Bruno", { status: "completed" }),
    stop("c", 2, "Ana"),
  ], NINE);
  expect(routes.map((route) => [route.name, route.stops.map((item) => item._id)])).toEqual([
    ["Ana", ["c"]],
    ["Bruno", ["feita", "b", "a"]],
    ["Sem técnico", ["x"]],
  ]);
});

test("o dia vai de meia-noite a meia-noite", () => {
  const { from, to } = dayRange(NINE, 1);
  expect(new Date(from).getDate()).toBe(12);
  expect(to - from).toBe(24 * 3_600_000);
});
