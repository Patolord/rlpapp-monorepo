import { describe, expect, test } from "vitest";

import { durationLabel, findCustomers, groupByDay, lastCustomers, planDay, whenLabel } from "./service-order-agenda";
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

describe("clientes da nova visita", () => {
  const customers = [
    { _id: "c1", name: "Clínica Vida Nova", address: "Rua das Acácias, 77" },
    { _id: "c2", name: "Padaria Real", address: null },
    { _id: "c3", name: "Hotel Paineiras", address: "Rua do Lago, 15" },
  ];

  test("a busca ignora acento e a ordem das palavras, e olha o endereço", () => {
    expect(ids(findCustomers(customers, "nova clinica"))).toEqual(["c1"]);
    expect(ids(findCustomers(customers, "acacias"))).toEqual(["c1"]);
    expect(findCustomers(customers, "")).toHaveLength(3);
  });

  test("os últimos atendidos não se repetem, e quem não tem cadastro fica de fora", () => {
    const recent = ["c3", null, "c3", "c1", "arquivado"].map((customerId) => ({ customerId }));
    expect(ids(lastCustomers(recent, customers))).toEqual(["c3", "c1"]);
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

  test("tempo no cliente", () => {
    expect([0, 45, 60, 80].map((minutes) => durationLabel(minutes * 60_000))).toEqual(["0 min", "45 min", "1h", "1h 20min"]);
  });

  test("as próximas ficam separadas por dia, e o primeiro é Amanhã", () => {
    const days = groupByDay([order("a", NOW + DAY), order("b", NOW + DAY + HOUR), order("c", NOW + 3 * DAY)], NOW);
    expect(days.map((day) => ids(day.orders))).toEqual([["a", "b"], ["c"]]);
    expect(days[0].label).toBe("Amanhã");
    expect(days[1].label).toContain("25/12");
  });
});
