import { describe, expect, test } from "vitest";
import {
  addCashDays,
  cashDayInMonth,
  cashDayOf,
  isCashDay,
  monthlyOccurrences,
  placeCashDue,
  projectCash,
  splitInstallments,
  type CashMovement,
} from "../src/financeiro/cashflow";

// Uma quarta-feira.
const TODAY = "2027-01-06";

describe("dias", () => {
  test("o dia é o de Brasília, também para o meio-dia UTC e a virada", () => {
    expect(cashDayOf(Date.parse("2027-01-06T02:59:00Z"))).toBe("2027-01-05");
    expect(cashDayOf(Date.parse("2027-01-06T12:00:00Z"))).toBe("2027-01-06");
  });

  test("recusa datas que não existem", () => {
    expect(isCashDay("2027-02-28")).toBe(true);
    expect(isCashDay("2027-02-30")).toBe(false);
    expect(isCashDay("06/01/2027")).toBe(false);
  });

  test("dia 31 cai no último dia do mês curto", () => {
    expect(cashDayInMonth("2027-02", 31)).toBe("2027-02-28");
    expect(monthlyOccurrences({ dueOn: "2026-12-31" }, "2026-12-31", "2027-03-31")).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
    ]);
  });

  test("o lançamento mensal para no fim e não começa antes da primeira vez", () => {
    expect(
      monthlyOccurrences({ dueOn: "2027-02-10", endsOn: "2027-03-31" }, TODAY, "2027-06-30")
    ).toEqual(["2027-02-10", "2027-03-10"]);
  });

  test("as parcelas somam o total, com a sobra na primeira", () => {
    const parts = splitInstallments(100_00, 3, "2027-01-31");
    expect(parts).toEqual([
      { dueOn: "2027-01-31", amountCents: 33_34 },
      { dueOn: "2027-02-28", amountCents: 33_33 },
      { dueOn: "2027-03-31", amountCents: 33_33 },
    ]);
  });
});

describe("placeCashDue", () => {
  const at = { today: TODAY, balanceDay: "2027-01-04" };
  const out = { direction: "out", certainty: "dated" } as const;

  test("conta vencida sai hoje; recebimento atrasado espera conferência", () => {
    expect(placeCashDue({ ...out, dueOn: "2027-01-02" }, at)).toEqual({
      place: "day",
      day: TODAY,
      late: true,
    });
    expect(
      placeCashDue({ direction: "in", certainty: "dated", dueOn: "2027-01-02" }, at)
    ).toEqual({ place: "review" });
  });

  test("vencimento suposto que já passou não vira dívida de hoje", () => {
    expect(placeCashDue({ ...out, certainty: "estimated", dueOn: "2026-06-01" }, at)).toEqual({
      place: "review",
    });
  });

  test("pago até o dia do saldo já está no saldo; depois, desconta no dia", () => {
    expect(placeCashDue({ ...out, dueOn: "2027-01-10", settledOn: "2027-01-04" }, at)).toEqual({
      place: "none",
    });
    expect(placeCashDue({ ...out, dueOn: "2027-01-10", settledOn: "2027-01-05" }, at)).toEqual({
      place: "day",
      day: "2027-01-05",
      late: false,
    });
  });

  test("folha e conta mensal contam no dia, sem ninguém marcar", () => {
    const automatic = { ...out, automatic: true };
    expect(placeCashDue({ ...automatic, dueOn: "2027-01-04" }, at)).toEqual({ place: "none" });
    expect(placeCashDue({ ...automatic, dueOn: "2027-01-05" }, at)).toMatchObject({
      day: "2027-01-05",
    });
  });

  test("o que cai depois de 90 dias fica fora", () => {
    expect(placeCashDue({ ...out, dueOn: addCashDays(TODAY, 90) }, at).place).toBe("day");
    expect(placeCashDue({ ...out, dueOn: addCashDays(TODAY, 91) }, at).place).toBe("none");
  });
});

describe("projectCash", () => {
  const project = (movements: CashMovement[], minimumCents = 0) =>
    projectCash({ today: TODAY, balanceCents: 1000, minimumCents, movements });

  test("a semana é julgada pelo pior dia, não pelo saldo de domingo", () => {
    const { weeks } = project([
      { day: "2027-01-12", direction: "out", amountCents: 1500, certainty: "dated" },
      { day: "2027-01-15", direction: "in", amountCents: 2000, certainty: "dated" },
    ]);
    expect(weeks[0]).toMatchObject({ start: TODAY, end: "2027-01-10", status: "ok" });
    expect(weeks[1]).toMatchObject({
      start: "2027-01-11",
      end: "2027-01-17",
      lowCents: -500,
      lowDay: "2027-01-12",
      closingCents: 1500,
      status: "short",
    });
    expect(weeks[2]!.status).toBe("ok");
  });

  test("separa a semana que falta da que depende das medições previstas", () => {
    const { weeks } = project([
      { day: "2027-01-08", direction: "in", amountCents: 300, certainty: "expected" },
      { day: "2027-01-12", direction: "out", amountCents: 1200, certainty: "dated" },
      { day: "2027-01-19", direction: "out", amountCents: 200, certainty: "estimated" },
    ]);
    expect(weeks.slice(0, 3).map((week) => week.status)).toEqual(["ok", "depends", "short"]);
    expect(weeks[0]).toMatchObject({ inCents: 0, expectedCents: 300, closingCents: 1000 });
  });

  test("o mínimo conta como limite, e exatamente no mínimo ainda está bem", () => {
    const movements: CashMovement[] = [
      { day: TODAY, direction: "out", amountCents: 400, certainty: "dated" },
    ];
    expect(project(movements, 600).weeks[0]!.status).toBe("ok");
    expect(project(movements, 601).weeks[0]!.status).toBe("short");
  });

  test("o que se moveu entre o saldo e hoje entra no saldo de abertura", () => {
    const { openingCents, points } = project([
      { day: "2027-01-05", direction: "out", amountCents: 100, certainty: "dated" },
    ]);
    expect(openingCents).toBe(900);
    expect(points).toHaveLength(91);
    expect(points[0]).toEqual({ day: TODAY, cents: 900, withExpectedCents: 900 });
  });
});
