import { describe, expect, test } from "vitest";

import { mapsRouteUrl, orderRoute, routeKm, type RouteStop } from "../src/manutencao/route";

const NINE = Date.UTC(2027, 0, 11, 12);
const HOUR = 3_600_000;

/** Parada numa linha reta: cada unidade de `at` é perto de 1 km. */
const stop = (id: string, at: number | null, extra: Partial<RouteStop> = {}) => ({
  id,
  address: `Rua ${id}, 1`,
  position: at === null ? null : { lat: -23.5 + at / 111, lng: -46.6 },
  date: NINE,
  fixedTime: false,
  ...extra,
});
const ids = (stops: { id: string }[]) => stops.map((item) => item.id).join("");

describe("orderRoute", () => {
  test("sem ponto de partida, começa pela ponta e não vai e volta", () => {
    const route = orderRoute([stop("c", 6), stop("a", 0), stop("d", 9), stop("b", 2)]);
    expect(["abcd", "dcba"]).toContain(ids(route));
    expect(routeKm(route)).toBeCloseTo(9, 1);
  });

  test("saindo da última visita, vai à mais próxima", () => {
    const from = { lat: -23.5 + 7 / 111, lng: -46.6 };
    expect(ids(orderRoute([stop("a", 0), stop("c", 6), stop("d", 9)], { from }))).toBe("cda");
  });

  test("a hora marcada manda: só entra antes o que cabe", () => {
    const at11 = stop("x", 20, { fixedTime: true, date: NINE + 2 * HOUR });
    const route = orderRoute([stop("a", 0), stop("b", 1), stop("c", 2), at11]);
    expect(ids(route).indexOf("x")).toBe(1);
    const at9 = stop("y", 20, { fixedTime: true, date: NINE });
    expect(ids(orderRoute([stop("a", 0), at9])).startsWith("y")).toBe(true);
  });

  test("duas horas marcadas ficam na ordem da hora, mesmo sem posição", () => {
    const late = stop("t", 0, { fixedTime: true, date: NINE + 5 * HOUR });
    const early = stop("m", null, { fixedTime: true, date: NINE + HOUR });
    expect(ids(orderRoute([late, early]))).toBe("mt");
  });

  test("sem posição vai para o fim, junto dos vizinhos de CEP", () => {
    const route = orderRoute([
      stop("p", null, { address: "Rua P, 05400-000" }),
      stop("q", null, { address: "Rua Q, 01310-100" }),
      stop("a", 0),
    ]);
    expect(ids(route)).toBe("aqp");
    expect(orderRoute([])).toEqual([]);
  });
});

test("mapsRouteUrl manda as paradas na ordem, com o limite do Google Maps", () => {
  const url = new URL(mapsRouteUrl([stop("a", 0), stop("b", 1), stop("c", 2)])!);
  expect(url.searchParams.get("destination")).toBe("Rua c, 1");
  expect(url.searchParams.get("waypoints")).toBe("Rua a, 1|Rua b, 1");
  const many = Array.from({ length: 14 }, (_, index) => stop(String(index), index));
  expect(new URL(mapsRouteUrl(many)!).searchParams.get("waypoints")!.split("|")).toHaveLength(9);
  expect(mapsRouteUrl([])).toBeNull();
});
