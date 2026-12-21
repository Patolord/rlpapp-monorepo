import { describe, expect, test } from "vitest";

import { dayLabel, initials, listTimeLabel, sameDay } from "./chat-time";

// Datas locais: o resultado não depende do fuso de quem roda o teste.
const at = (day: number, hour = 12, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const NOW = at(21, 18); // segunda-feira, 21/12/2026

describe("listTimeLabel", () => {
  test("hoje mostra só a hora", () => {
    expect(listTimeLabel(at(21, 0, 5), NOW)).toBe("00:05");
  });
  test("ontem, mesmo que há menos de 24 h", () => {
    expect(listTimeLabel(at(20, 23, 50), NOW)).toBe("Ontem");
  });
  test("na última semana, o dia da semana", () => {
    expect(listTimeLabel(at(16), NOW)).toBe("quarta-feira");
  });
  test("antes disso, a data", () => {
    expect(listTimeLabel(at(14), NOW)).toBe("14/12/2026");
  });
});

describe("dayLabel", () => {
  test("hoje, ontem, dia da semana e data", () => {
    expect(dayLabel(at(21, 8), NOW)).toBe("Hoje");
    expect(dayLabel(at(20), NOW)).toBe("Ontem");
    expect(dayLabel(at(19), NOW)).toBe("sábado");
    expect(dayLabel(at(1), NOW)).toBe("01/12/2026");
  });
});

test("sameDay compara o dia do calendário", () => {
  expect(sameDay(at(21, 0, 1), at(21, 23, 59))).toBe(true);
  expect(sameDay(at(20, 23, 59), at(21, 0, 1))).toBe(false);
});

describe("initials", () => {
  test("primeira e última palavra", () => {
    expect(initials("Carlos Mendes")).toBe("CM");
    expect(initials("ana maria de souza")).toBe("AS");
    expect(initials("Lilian")).toBe("L");
  });
  test("telefone ou vazio não viram iniciais", () => {
    expect(initials("+55 21 99777-1234")).toBe("");
    expect(initials(null)).toBe("");
  });
});
