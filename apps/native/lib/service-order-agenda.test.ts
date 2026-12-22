import { describe, expect, test } from "vitest";

import { planDay } from "./service-order-agenda";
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
