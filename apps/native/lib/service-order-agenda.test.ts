import { describe, expect, test } from "vitest";

import { groupByDay, planDay, whenLabel } from "./service-order-agenda";
import type { OpenServiceOrder, ServiceVisit } from "./service-visits";

const NOW = new Date(2026, 11, 22, 10, 0).getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const order = (id: string, date: number, clientId: string | null = null) =>
  ({ _id: id, date, clientId }) as unknown as OpenServiceOrder;
const visit = (clientId: string, orderId: string | null, at: number, finishedAt?: number) =>
  ({ clientId, orderId, checkIn: { at }, finishedAt }) as unknown as ServiceVisit;

const plan = (open: OpenServiceOrder[], visits: ServiceVisit[] = [], recent: { _id: string; date: number }[] = []) =>
  planDay({ open, recent }, visits, NOW);
const ids = (orders: { _id: string }[]) => orders.map((item) => item._id);

describe("planDay", () => {
  test("a próxima é a mais cedo de hoje, mesmo com atrasadas", () => {
    const day = plan([order("tarde", NOW + 4 * HOUR), order("ontem", NOW - DAY), order("logo", NOW + HOUR)]);
    expect(day.next?._id).toBe("logo");
    expect(ids(day.rest)).toEqual(["tarde"]);
    expect(ids(day.late)).toEqual(["ontem"]);
  });

  test("sem visita hoje, vem a atrasada; sem atrasada, a do próximo dia", () => {
    expect(plan([order("amanha", NOW + DAY), order("ontem", NOW - DAY)]).next?._id).toBe("ontem");
    expect(plan([order("amanha", NOW + DAY)]).next?._id).toBe("amanha");
    expect(plan([]).next).toBeNull();
  });

  test("visita em andamento no aparelho vem antes, e a OS dela não se repete", () => {
    const day = plan([order("a", NOW), order("b", NOW + HOUR)], [visit("v1", "a", NOW - HOUR)]);
    expect(day.active.map((item) => item.clientId)).toEqual(["v1"]);
    expect(day.next).toBeNull();
    expect(ids(day.rest)).toEqual(["b"]);
  });

  test("concluída hoje conta uma vez só, na fila ou já recebida", () => {
    const visits = [visit("v1", "a", NOW - 2 * HOUR, NOW - HOUR), visit("v2", "b", NOW - HOUR, NOW)];
    const day = plan([], visits, [
      { _id: "a", date: NOW - 2 * HOUR },
      { _id: "velha", date: NOW - 3 * DAY },
    ]);
    expect(ids(day.done)).toEqual(["a"]);
    expect(day.waiting.map((item) => item.clientId)).toEqual(["v2"]);
  });
});

describe("rótulos da agenda", () => {
  // 22/12/2026 é uma terça-feira.
  test("hoje mostra a hora; dias próximos, o dia da semana; os demais, a data", () => {
    expect(whenLabel(NOW + 3 * HOUR, NOW)).toBe("13:00");
    expect(whenLabel(NOW - DAY, NOW)).toBe("Seg");
    expect(whenLabel(NOW + 2 * DAY, NOW)).toBe("Qui");
    expect(whenLabel(NOW - 7 * DAY, NOW)).toBe("15/12");
  });

  test("as próximas ficam separadas por dia, e o primeiro é Amanhã", () => {
    const days = groupByDay([order("a", NOW + DAY), order("b", NOW + DAY + HOUR), order("c", NOW + 3 * DAY)], NOW);
    expect(days.map((day) => ids(day.orders))).toEqual([["a", "b"], ["c"]]);
    expect(days[0].label).toBe("Amanhã");
    expect(days[1].label).toContain("25/12");
  });
});
