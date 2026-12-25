import { describe, expect, test } from "vitest";
import {
  distributeCents,
  saleMaterialCents,
  sheetCostCents,
} from "../src/comercial/proposalValues";

describe("distributeCents", () => {
  test("fecha com o total mesmo quando a divisão não é exata", () => {
    expect(distributeCents(100, [1, 1, 1])).toEqual([34, 33, 33]);
    const split = distributeCents(48_000_001, [21_345_678, 9_876_543, 17_000_007]);
    expect(split.reduce((a, b) => a + b, 0)).toBe(48_000_001);
  });

  test("sem pesos divide por igual; sem partes não devolve nada", () => {
    expect(distributeCents(9, [0, 0])).toEqual([5, 4]);
    expect(distributeCents(9, [])).toEqual([]);
  });
});

test("o material vendido segue a proporção do custo", () => {
  const cost = { materialCents: 60_000, laborCents: 20_000, extrasEachCents: 1_000 };
  expect(sheetCostCents(cost)).toBe(83_000);
  expect(saleMaterialCents(120_000, cost)).toBe(90_000);
  expect(saleMaterialCents(120_000, { ...cost, materialCents: 0 })).toBe(0);
});
