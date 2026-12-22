import { describe, expect, test } from "vitest";

import { purchaseOrderActions } from "./purchase-order-actions";

describe("ações de status da OC", () => {
  test("o passo seguinte vem antes da correção e do cancelamento", () => {
    expect(purchaseOrderActions("authorized")).toEqual([
      { to: "delivered", label: "Registrar entrega", kind: "forward" },
      { to: "awaiting_authorization", label: "Desfazer autorização", kind: "back" },
      { to: "cancelled", label: "Cancelar OC", kind: "cancel" },
    ]);
  });

  test("rascunho, faturada e cancelada", () => {
    expect(purchaseOrderActions("draft").map((a) => a.label)).toEqual([
      "Enviar para autorização",
      "Cancelar OC",
    ]);
    expect(purchaseOrderActions("invoiced")).toEqual([
      { to: "delivered", label: "Desfazer faturamento", kind: "back" },
    ]);
    expect(purchaseOrderActions("cancelled")).toEqual([
      { to: "draft", label: "Reabrir como rascunho", kind: "forward" },
    ]);
    expect(purchaseOrderActions("awaiting_authorization")[0]).toMatchObject({
      to: "authorized",
      label: "Autorizar",
    });
  });
});
