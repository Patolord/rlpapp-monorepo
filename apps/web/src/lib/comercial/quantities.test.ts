import { expect, test } from "vitest";

import { proposalQuantities } from "./quantities";

const item = (rawDescription: string, quantity: number | null, sheet: string, removed = false) => ({
  rawDescription,
  quantity,
  unit: "m",
  sheet,
  externalRemovedAt: removed ? 1 : null,
});

test("soma o mesmo item de locais diferentes e deixa de fora o que saiu do orçamento", () => {
  expect(
    proposalQuantities(
      [
        item("Duto 200", 10, "Exaustão"),
        item("duto 200 ", 5, "EXAUSTÃO"),
        item("Duto 250", 3, "Exaustão", true),
        item("Cabo", null, "Elétrica"),
      ],
      ["Exaustão", "Elétrica"]
    )
  ).toEqual([
    {
      name: "Exaustão",
      items: [{ key: "duto 200|m", description: "Duto 200", unit: "m", quantity: 15 }],
    },
  ]);
});
