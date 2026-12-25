import { describe, expect, test } from "vitest";

import {
  customerPageMessage,
  customerPageUrl,
  parseCustomerPageSearch,
  quotesToAnswer,
  requestDescription,
  visitDay,
  visitsByYear,
  type CustomerPageQuote,
  type CustomerPageVisit,
  type CustomerRequestRow,
} from "./customer-page";

const at = (year: number, month: number, day: number, hour = 9) =>
  new Date(year, month - 1, day, hour).getTime();

describe("página do cliente", () => {
  test("a mensagem leva o link, o prazo e o nome do local quando há um", () => {
    const url = customerPageUrl("https://app.example.com", "abc");
    const link = { customerName: "Administradora", siteName: "Torre Norte", expiresAt: at(2027, 12, 25) };
    const message = customerPageMessage(link, url);
    expect(message).toContain("página de Torre Norte");
    expect(message).toContain("https://app.example.com/cliente/abc");
    expect(message).toContain("25/12/2027");
    expect(customerPageMessage({ ...link, siteName: null }, url)).toContain("de Administradora");
  });

  test("a hora só aparece quando foi combinada", () => {
    const date = at(2027, 1, 20, 14);
    expect(visitDay({ date, fixedTime: true })).toBe("quarta-feira, 20 de janeiro, às 14:00");
    expect(visitDay({ date, fixedTime: false })).toBe("quarta-feira, 20 de janeiro");
  });

  test("agrupa as visitas por ano sem mudar a ordem", () => {
    const visits = [at(2027, 1, 5), at(2026, 12, 9), at(2026, 11, 9)].map(
      (date) => ({ date }) as CustomerPageVisit
    );
    expect(visitsByYear(visits).map(({ year, visits: list }) => [year, list.length])).toEqual([
      [2027, 1],
      [2026, 2],
    ]);
  });

  test("o endereço aceita só abas que existem", () => {
    expect(parseCustomerPageSearch({ aba: "pmoc", local: "x" })).toEqual({ aba: "pmoc", local: "x" });
    expect(parseCustomerPageSearch({ aba: "outra", local: 1 })).toEqual({});
  });

  test("só conta os orçamentos que ainda esperam resposta dentro do prazo", () => {
    const now = at(2027, 1, 10);
    const quote = (over: Partial<CustomerPageQuote>) =>
      ({ sentAt: at(2027, 1, 5), validUntil: at(2027, 1, 20), approved: null, ...over }) as CustomerPageQuote;
    expect(
      quotesToAnswer([quote({}), quote({ approved: true }), quote({ validUntil: at(2027, 1, 9) })], now)
    ).toBe(1);
  });

  test("a OS do pedido diz quem pediu e qual equipamento", () => {
    const request = {
      text: "Não gela",
      equipmentLabel: "AC-01 · Split",
      contactName: "Carlos",
      contactPhone: "11 95555-4444",
    } as CustomerRequestRow;
    expect(requestDescription(request)).toBe(
      "Não gela\n\nEquipamento: AC-01 · Split\n\nPedido por Carlos, 11 95555-4444"
    );
  });
});
