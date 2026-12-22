import { describe, expect, test } from "vitest";

import {
  fromDateTimeInput,
  monthRange,
  monthWeeks,
  searchServiceOrders,
  shiftMonth,
  toDateTimeInput,
  visitDuration,
  type ServiceOrderRow,
} from "./service-orders";

describe("calendário de OS", () => {
  test("semanas do mês cobrem todos os dias, em linhas de 7", () => {
    const weeks = monthWeeks({ year: 2026, month: 11 });
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(weeks.flat().filter((day) => day !== null)).toHaveLength(31);
    // 01/12/2026 é uma terça.
    expect(weeks[0]?.slice(0, 3)).toEqual([null, null, 1]);
  });

  test("virar o ano", () => {
    expect(shiftMonth({ year: 2026, month: 11 }, 1)).toEqual({ year: 2027, month: 0 });
    const { from, to } = monthRange({ year: 2026, month: 11 });
    expect(new Date(from).getDate()).toBe(1);
    expect(new Date(to).getFullYear()).toBe(2027);
  });

  test("data e hora do campo voltam iguais", () => {
    expect(fromDateTimeInput("2026-12-21T09:30")).not.toBeNull();
    expect(toDateTimeInput(fromDateTimeInput("2026-12-21T09:30")!)).toBe("2026-12-21T09:30");
    expect(fromDateTimeInput("")).toBeNull();
  });
});

test("tempo no cliente", () => {
  const minutes = (value: number) => visitDuration(0, value * 60_000);
  expect([minutes(45), minutes(120), minutes(65)]).toEqual(["45 min", "2h", "1h05"]);
});

test("busca ignora acento e olha técnico e pendência", () => {
  const row = (extra: Partial<ServiceOrderRow>) =>
    ({
      number: 1,
      customerName: "ETC",
      address: null,
      technicianName: null,
      description: null,
      pendingNote: null,
      ...extra,
    }) as ServiceOrderRow;
  const orders = [row({ technicianName: "João" }), row({ pendingNote: "Falta a placa" })];
  expect(searchServiceOrders(orders, "joao")).toEqual([orders[0]]);
  expect(searchServiceOrders(orders, "PLACA")).toEqual([orders[1]]);
  expect(searchServiceOrders(orders, " ")).toEqual(orders);
});
