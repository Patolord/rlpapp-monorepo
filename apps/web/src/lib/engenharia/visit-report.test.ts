import { describe, expect, test } from "vitest";

import { mailtoUrl, reportMessage, whatsAppNumber, whatsAppUrl } from "./visit-report";

describe("envio do relatório", () => {
  test("telefone vira número do WhatsApp com o código do país", () => {
    expect(whatsAppNumber("(11) 90000-0000")).toBe("5511900000000");
    expect(whatsAppNumber("011 3000-0000")).toBe("551130000000");
    expect(whatsAppNumber("+55 11 90000-0000")).toBe("5511900000000");
    expect(whatsAppNumber("5511900000000")).toBe("5511900000000");
    expect(whatsAppNumber("+351 900 000 000")).toBe("351900000000");
    expect(whatsAppNumber("90000-0000")).toBeNull();
    expect(whatsAppNumber("ramal 12")).toBeNull();
  });

  test("a mensagem leva o link, e a pendência só enquanto está aberta", () => {
    const order = {
      number: 12,
      type: "preventive" as const,
      date: new Date(2027, 0, 11, 9).getTime(),
      address: "Rua Inventada, 100",
      pendingNote: "Trocar o filtro",
      pendingOpen: true,
    };
    const text = reportMessage(order, "https://exemplo/relatorio/abc");
    expect(text).toContain("11/01/2027 em Rua Inventada, 100");
    expect(text).toContain("Ficou pendente: Trocar o filtro");
    expect(text.endsWith("https://exemplo/relatorio/abc")).toBe(true);
    expect(reportMessage({ ...order, pendingOpen: false }, "x")).not.toContain("Ficou pendente");
  });

  test("os links levam o texto codificado", () => {
    expect(whatsAppUrl("5511900000000", "Olá & até")).toBe(
      "https://wa.me/5511900000000?text=Ol%C3%A1%20%26%20at%C3%A9"
    );
    expect(mailtoUrl("a@example.com", "Visita", "1\n2")).toBe(
      "mailto:a%40example.com?subject=Visita&body=1%0D%0A2"
    );
  });
});
