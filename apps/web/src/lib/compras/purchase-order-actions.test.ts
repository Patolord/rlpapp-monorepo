import { describe, expect, test } from "vitest";

import { purchaseOrderActions } from "./purchase-order-actions";

const can = { canAuthorize: true };

describe("ações de status da OC", () => {
  test("o passo seguinte vem antes da correção e do cancelamento", () => {
    expect(purchaseOrderActions("authorized", can)).toEqual([
      { to: "delivered", label: "Registrar entrega", kind: "forward" },
      { to: "awaiting_authorization", label: "Desfazer autorização", kind: "back" },
      { to: "cancelled", label: "Cancelar OC", kind: "cancel" },
    ]);
  });

  test("rascunho, faturada e cancelada", () => {
    expect(purchaseOrderActions("draft", can).map((a) => a.label)).toEqual([
      "Enviar para autorização",
      "Cancelar OC",
    ]);
    expect(purchaseOrderActions("invoiced", can)).toEqual([
      { to: "delivered", label: "Desfazer faturamento", kind: "back" },
    ]);
    expect(purchaseOrderActions("cancelled", can)).toEqual([
      { to: "draft", label: "Reabrir como rascunho", kind: "forward" },
    ]);
    expect(purchaseOrderActions("awaiting_authorization", can)[0]).toMatchObject({
      to: "authorized",
      label: "Autorizar",
    });
  });

  test("sem compras.autorizar, Autorizar some, mas desfazer a entrega continua", () => {
    const cannot = { canAuthorize: false };
    expect(purchaseOrderActions("awaiting_authorization", cannot).map((a) => a.to)).toEqual([
      "draft",
      "cancelled",
    ]);
    expect(purchaseOrderActions("delivered", cannot)).toContainEqual({
      to: "authorized",
      label: "Desfazer entrega",
      kind: "back",
    });
  });
});
