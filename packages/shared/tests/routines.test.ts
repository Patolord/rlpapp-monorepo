import { describe, expect, test } from "vitest";
import {
  byNeighborhood,
  isBusinessDay,
  nextRoutineDate,
  routineDue,
  spreadVisitDays,
  visitDate,
} from "../src/manutencao/routines";

describe("dia da visita", () => {
  test("pula fim de semana e feriado nacional", () => {
    expect(visitDate("2027-01", 25)).toBe("2027-01-25");
    expect(visitDate("2026-12", 25)).toBe("2026-12-28");
    // Sexta-feira Santa de 2027 é 26/03; de 2028, 14/04.
    expect(isBusinessDay("2027-03-26")).toBe(false);
    expect(isBusinessDay("2028-04-14")).toBe(false);
    expect(visitDate("2027-03", 26)).toBe("2027-03-29");
  });

  test("não passa para o mês seguinte", () => {
    // 28/02/2027 é domingo.
    expect(visitDate("2027-02", 28)).toBe("2027-02-26");
  });
});

describe("rotina", () => {
  const quarterly = { frequency: "quarterly" as const, startCompetence: "2026-12", visitDay: 10 };

  test("conta o intervalo do primeiro mês e respeita o fim", () => {
    expect(routineDue(quarterly, "2026-11")).toBe(false);
    expect(routineDue(quarterly, "2027-02")).toBe(false);
    expect(routineDue(quarterly, "2027-03")).toBe(true);
    expect(routineDue({ ...quarterly, endCompetence: "2027-02" }, "2027-03")).toBe(false);
  });

  test("próxima data a partir de hoje", () => {
    expect(nextRoutineDate(quarterly, "2026-12-10")).toBe("2026-12-10");
    expect(nextRoutineDate(quarterly, "2026-12-11")).toBe("2027-03-10");
    expect(nextRoutineDate({ ...quarterly, frequency: "annual" }, "2026-12-11")).toBe("2027-12-10");
    expect(nextRoutineDate({ ...quarterly, endCompetence: "2027-01" }, "2026-12-11")).toBeNull();
  });
});

describe("espalhar pelo mês", () => {
  test("usa dias úteis e desvia dos dias cheios do técnico", () => {
    // Fevereiro de 2027: dias 1 a 5 são úteis, 6 e 7 fim de semana.
    expect(spreadVisitDays("2027-02", [1, 2], 6)).toEqual([3, 4, 5, 8, 9, 10]);
    const many = spreadVisitDays("2027-02", [], 45);
    expect(many).toHaveLength(45);
    expect(many.filter((day) => day === 1)).toHaveLength(3);
  });

  test("junta por CEP; sem CEP, pelo endereço; sem endereço, no fim", () => {
    const list = [undefined, "Rua B", "Rua X, 04500-000", "Rua A", "Rua Y, 01300-100"];
    expect(list.sort(byNeighborhood)).toEqual([
      "Rua Y, 01300-100",
      "Rua X, 04500-000",
      "Rua A",
      "Rua B",
      undefined,
    ]);
  });
});
