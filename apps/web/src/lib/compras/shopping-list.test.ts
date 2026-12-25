import { describe, expect, test } from "vitest";

import {
  draftOrder,
  groupShoppingItems,
  parseQuantity,
  remainingQuantity,
  type ShoppingItem,
} from "./shopping-list";

const item = (fields: Partial<ShoppingItem>): ShoppingItem => ({
  key: "k",
  sheet: "Exaustão",
  description: "Duto 200",
  unit: "m",
  materialId: null,
  plannedQuantity: 10,
  orderedQuantity: 0,
  plannedCents: 100_000,
  orders: [],
  ...fields,
});

describe("lista de compras", () => {
  test("agrupa por disciplina, com o que não é de nenhuma no fim", () => {
    const groups = groupShoppingItems([
      item({ sheet: "Diversos" }),
      item({ sheet: "EXAUSTÃO - STUDIOS" }),
      item({ sheet: "Infra AC" }),
    ]);
    expect(groups.map((group) => group.label)).toEqual(["Infra AC", "Exaustão", "Sem disciplina"]);
  });

  test("a OC leva a disciplina única e o valor orçado da quantidade escolhida", () => {
    expect(draftOrder([{ item: item({}), quantity: 4 }])).toEqual({
      lines: [
        { sheet: "Exaustão", description: "Duto 200", unit: "m", materialId: undefined, quantity: 4 },
      ],
      values: { discipline: "Exaustão", description: "Duto 200", amount: "400,00" },
    });
  });

  test("disciplinas misturadas ou item sem preço ficam para a pessoa preencher", () => {
    const { values } = draftOrder([
      { item: item({}), quantity: 1 },
      { item: item({ sheet: "Elétrica", description: "Cabo", plannedCents: 0 }), quantity: 1 },
    ]);
    expect(values).toEqual({ discipline: "", description: "Duto 200, Cabo", amount: "" });
  });

  test("falta comprar nunca é negativo, e a quantidade é em português", () => {
    expect(remainingQuantity(item({ orderedQuantity: 12 }))).toBe(0);
    expect(remainingQuantity(item({ plannedQuantity: 0.3, orderedQuantity: 0.1 }))).toBe(0.2);
    expect([parseQuantity("1.250,5"), parseQuantity("2.5"), parseQuantity("0")]).toEqual([
      1250.5,
      null,
      null,
    ]);
  });
});
