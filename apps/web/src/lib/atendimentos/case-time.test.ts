import { describe, expect, test } from "vitest";

import { dueLabel, suggestedDueAt } from "./case-time";

const now = new Date(2026, 11, 22, 12, 0).getTime();
const HOUR = 3_600_000;

describe("prazo do atendimento", () => {
  test("mostra o que falta e o atraso", () => {
    expect(dueLabel(now + 20_000, now)).toBe("Vence em 1 min");
    expect(dueLabel(now + 5 * HOUR, now)).toBe("Vence em 5 h");
    expect(dueLabel(now - 30 * HOUR, now)).toBe("Venceu há 1 dia");
    expect(dueLabel(now - 72 * HOUR, now)).toBe("Venceu há 3 dias");
  });

  test("sugere o próximo dia útil às 17h", () => {
    expect(new Date(suggestedDueAt(now)).toString()).toBe(new Date(2026, 11, 23, 17).toString());
    const friday = new Date(2026, 11, 18, 20).getTime();
    expect(new Date(suggestedDueAt(friday)).toString()).toBe(new Date(2026, 11, 21, 17).toString());
  });
});
