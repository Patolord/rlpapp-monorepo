import { describe, expect, test } from "vitest";

import { civilDateFromInput, civilDateToInput } from "./civil-date";

describe("datas sem hora", () => {
  test("o dia escolhido vira o meio-dia UTC, como na API", () => {
    expect(civilDateFromInput("2026-06-10")).toBe(Date.UTC(2026, 5, 10, 12));
    expect(civilDateFromInput("")).toBeNull();
    expect(civilDateFromInput("2026-13-40")).toBeNull();
  });

  test("lê o mesmo dia do meio-dia UTC e da meia-noite de Brasília", () => {
    expect(civilDateToInput(Date.UTC(2026, 5, 10, 12))).toBe("2026-06-10");
    // Lançamento antigo: meia-noite em Brasília (03:00Z).
    expect(civilDateToInput(Date.UTC(2026, 5, 10, 3))).toBe("2026-06-10");
    expect(civilDateToInput(null)).toBe("");
  });

  test("vencer no dia da emissão importada não fica antes dela", () => {
    const issuedAt = Date.UTC(2026, 5, 10, 12);
    const dueDate = civilDateFromInput(civilDateToInput(issuedAt));
    expect(dueDate).toBe(issuedAt);
  });
});
