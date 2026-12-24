import { describe, expect, test } from "vitest";

import {
  inventoryRequestDisplayStatus,
  isRequestFullySent,
  remainingToSend,
  requestItemProgressLabel,
} from "../src/estoque/requests";

describe("andamento do pedido de material", () => {
  test("envio incompleto aparece como tal, com o pedido aberto ou encerrado", () => {
    const items = [
      { quantity: 8, sentQuantity: 3 },
      { quantity: 5, sentQuantity: 0 },
    ];
    expect(inventoryRequestDisplayStatus({ status: "approved", items })).toBe("partially_sent");
    expect(inventoryRequestDisplayStatus({ status: "fulfilled", items })).toBe("closed_short");
    expect(
      inventoryRequestDisplayStatus({ status: "fulfilled", items: [{ quantity: 5, sentQuantity: 5 }] })
    ).toBe("fulfilled");
    expect(
      inventoryRequestDisplayStatus({ status: "approved", items: [{ quantity: 5, sentQuantity: 0 }] })
    ).toBe("approved");
  });

  test("somas de quantidades quebradas não deixam sobra", () => {
    const item = { quantity: 0.3, sentQuantity: 0.1 + 0.2 };
    expect(remainingToSend(item)).toBe(0);
    expect(isRequestFullySent([item])).toBe(true);
    expect(remainingToSend({ quantity: 1, sentQuantity: 0.7 })).toBe(0.3);
    expect(remainingToSend({ quantity: 1, sentQuantity: 4 })).toBe(0);
  });

  test("o rótulo diz quanto do item saiu", () => {
    expect(requestItemProgressLabel({ quantity: 10, sentQuantity: 8 })).toBe("enviado 8 de 10");
    expect(requestItemProgressLabel({ quantity: 10, sentQuantity: 10 })).toBe("enviado");
    expect(requestItemProgressLabel({ quantity: 10, sentQuantity: 0 })).toBeNull();
  });
});
