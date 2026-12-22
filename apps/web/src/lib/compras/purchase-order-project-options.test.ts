import { describe, expect, test } from "vitest";

import {
  matchesPurchaseOrderProject,
  purchaseOrderProjectLabel,
} from "./purchase-order-project-options";

const alfa = { name: "Edifício São João", legacyNumber: 1779, customerName: "Construtora Alfa" };
const semNumero = { name: "Galpão Beta", legacyNumber: null, customerName: null };

describe("seletor de obra da OC", () => {
  test("rótulo com o número da obra, ou só o nome", () => {
    expect(purchaseOrderProjectLabel(alfa)).toBe("1779 · Edifício São João");
    expect(purchaseOrderProjectLabel(semNumero)).toBe("Galpão Beta");
  });

  test("busca por número, nome sem acento e cliente; cada palavra precisa aparecer", () => {
    expect(matchesPurchaseOrderProject(alfa, "")).toBe(true);
    expect(matchesPurchaseOrderProject(alfa, "1779")).toBe(true);
    expect(matchesPurchaseOrderProject(alfa, "177")).toBe(true);
    expect(matchesPurchaseOrderProject(alfa, "sao joao")).toBe(true);
    expect(matchesPurchaseOrderProject(alfa, "ALFA 1779")).toBe(true);
    expect(matchesPurchaseOrderProject(alfa, "alfa 1766")).toBe(false);
    expect(matchesPurchaseOrderProject(semNumero, "galpao")).toBe(true);
    expect(matchesPurchaseOrderProject(semNumero, "1779")).toBe(false);
  });
});
