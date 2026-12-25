import { describe, expect, test } from "vitest";

import {
  emptyPurchaseOrderForm,
  eventDateFromInput,
  parsePurchaseOrderForm,
  purchaseOrderFormFromOrder,
  toCreateArgs,
  toUpdatePatch,
  type ParsedPurchaseOrderForm,
  type PurchaseOrderFormSource,
  type PurchaseOrderFormValues,
} from "./purchase-order-form";

const filled: PurchaseOrderFormValues = {
  ...emptyPurchaseOrderForm("2026-12-10"),
  amount: "1.234,56",
  supplierNameRaw: "  Frigelar  ",
  discipline: "electrical",
};

function parsed(values = filled): ParsedPurchaseOrderForm {
  const result = parsePurchaseOrderForm(values);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const source: PurchaseOrderFormSource = {
  number: "26.37838CO",
  supplierId: null,
  supplierNameRaw: "Frigelar",
  discipline: "electrical",
  description: null,
  amountCents: 123456,
  billing: "direct",
  deliveryLocation: "obra",
  issuedAt: Date.UTC(2026, 11, 10, 3),
  expectedDeliveryAt: null,
  notes: null,
  pdfSharePointUrl: null,
};

describe("formulário de OC", () => {
  test("converte valor, datas e textos; número vazio fica para o backend", () => {
    const value = parsed();
    expect(value.amountCents).toBe(123456);
    expect(value.issuedAt).toBe(Date.UTC(2026, 11, 10, 12));
    expect(value.number).toBeNull();
    expect(value.supplierNameRaw).toBe("Frigelar");
    expect(value.description).toBeNull();
    expect(toCreateArgs(value)).toMatchObject({
      amountCents: 123456,
      number: undefined,
      status: "awaiting_authorization",
    });
  });

  test("recusa número fora do padrão, ano trocado e valor zero", () => {
    expect(parsePurchaseOrderForm({ ...filled, number: "2637838" }).ok).toBe(false);
    const wrongYear = parsePurchaseOrderForm({ ...filled, number: "25.37838CO" });
    expect(wrongYear.ok).toBe(false);
    expect(parsePurchaseOrderForm({ ...filled, amount: "0" }).ok).toBe(false);
    expect(parsePurchaseOrderForm({ ...filled, amount: "abc" }).ok).toBe(false);
    expect(parsePurchaseOrderForm({ ...filled, amount: "10.50" }).ok).toBe(false);
    expect(parsePurchaseOrderForm({ ...filled, amount: "10,50,20" }).ok).toBe(false);
    expect(parsePurchaseOrderForm({ ...filled, amount: "10 50" }).ok).toBe(false);
    expect(parsePurchaseOrderForm({ ...filled, amount: "1.234 ,56" }).ok).toBe(false);
  });

  test("aceita valores em reais como se digita no Brasil", () => {
    const cents = (amount: string) => {
      const result = parsePurchaseOrderForm({ ...filled, amount });
      return result.ok ? result.value.amountCents : null;
    };
    expect(cents("1.234,56")).toBe(123456);
    expect(cents("1234,5")).toBe(123450);
    expect(cents("R$ 10,00")).toBe(1000);
    expect(cents("  R$10,00 ")).toBe(1000);
    expect(cents("1.000")).toBe(100000);
    expect(parsePurchaseOrderForm({ ...filled, issuedAt: "" }).ok).toBe(false);
    expect(parsePurchaseOrderForm({ ...filled, pdfSharePointUrl: "http://x" }).ok).toBe(false);
  });

  test("normaliza o número digitado", () => {
    expect(parsed({ ...filled, number: " 26.37838co " }).number).toBe("26.37838CO");
  });

  test("fornecedor cadastrado descarta o nome digitado", () => {
    const value = parsed({ ...filled, supplierId: "sup1" });
    expect(value.supplierId).toBe("sup1");
    expect(value.supplierNameRaw).toBeNull();
  });

  test("a edição manda só o que mudou", () => {
    const form = purchaseOrderFormFromOrder(source);
    expect(form.amount).toBe("1.234,56");
    expect(form.issuedAt).toBe("2026-12-10");
    const initial = parsed(form);
    expect(toUpdatePatch(initial, parsed(form))).toEqual({});
    expect(toUpdatePatch(initial, parsed({ ...form, discipline: "", amount: "10,00" }))).toEqual({
      discipline: null,
      amountCents: 1000,
    });
    expect(toUpdatePatch(initial, parsed({ ...form, supplierId: "sup1" }))).toEqual({
      supplierId: "sup1",
      supplierNameRaw: null,
    });
  });

  test("disciplina da planilha fora da lista só muda quando alguém escolhe uma", () => {
    const form = purchaseOrderFormFromOrder({ ...source, discipline: "Dutos" });
    expect(form.discipline).toBe("");
    const initial = parsed(form);
    expect(toUpdatePatch(initial, parsed({ ...form, notes: "Conferida" }))).toEqual({
      notes: "Conferida",
    });
    expect(toUpdatePatch(initial, parsed({ ...form, discipline: "exhaust" }))).toEqual({
      discipline: "exhaust",
    });
  });

  test("OC sem fornecedor não vira o nome provisório", () => {
    const form = purchaseOrderFormFromOrder({ ...source, supplierNameRaw: null });
    expect(form.supplierNameRaw).toBe("");
  });

  test("sem a OC original validada, a edição manda tudo menos o status", () => {
    const patch = toUpdatePatch(null, parsed({ ...filled, number: "26.37838CO" }));
    expect(patch).toMatchObject({ number: "26.37838CO", amountCents: 123456 });
    expect(patch).not.toHaveProperty("status");
  });

  test("data de evento de hoje fica para o backend", () => {
    expect(eventDateFromInput("", "2026-12-10")).toBeUndefined();
    expect(eventDateFromInput("2026-12-10", "2026-12-10")).toBeUndefined();
    expect(eventDateFromInput("2026-12-08", "2026-12-10")).toBe(Date.UTC(2026, 11, 8, 12));
  });
});
