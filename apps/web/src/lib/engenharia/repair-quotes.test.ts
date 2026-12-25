import { describe, expect, test } from "vitest";

import {
  emptyItem,
  filledItems,
  fromItemDraft,
  isUnreadablePrice,
  repairQueues,
  repairQuoteMessage,
  toItemDraft,
  type RepairQuoteRow,
} from "./repair-quotes";

const NOW = 1_000_000;

function row(id: string, extra: Partial<RepairQuoteRow>): RepairQuoteRow {
  return {
    _id: id as RepairQuoteRow["_id"],
    number: 1,
    reference: null,
    service: null,
    submittedAt: null,
    clearedAt: null,
    orderId: "os" as RepairQuoteRow["orderId"],
    customerName: "Clínica Inventada",
    address: null,
    problem: "Compressor travado",
    stopped: false,
    totalCents: 100,
    createdAt: 0,
    sentAt: null,
    validUntil: null,
    approved: null,
    decidedAt: null,
    discardedAt: null,
    repairOrderId: null,
    ...extra,
  };
}

describe("filas de orçamento de reparo", () => {
  test("cada situação cai numa fila, com o mais urgente em cima", () => {
    const queues = repairQueues(
      [
        row("rascunho-novo", { createdAt: 20 }),
        row("rascunho-velho", { createdAt: 10 }),
        row("parado", { createdAt: 30, stopped: true }),
        row("pedido", { submittedAt: 5 }),
        row("liberado", { submittedAt: 5, clearedAt: 6 }),
        row("enviado", { clearedAt: 6, sentAt: 50, validUntil: NOW }),
        row("vencido", { sentAt: 40, validUntil: NOW - 1 }),
        row("aprovado", { sentAt: 1, approved: true, decidedAt: 5 }),
        row("recusado", { sentAt: 1, approved: false, decidedAt: 5 }),
        row("descartado", { discardedAt: 5 }),
      ],
      NOW
    );
    const ids = Object.fromEntries(
      Object.entries(queues).map(([queue, quotes]) => [queue, quotes.map((quote) => quote._id)])
    );
    expect(ids).toEqual({
      "a-preparar": ["parado", "rascunho-velho", "rascunho-novo"],
      "para-aprovar": ["pedido"],
      "para-enviar": ["liberado"],
      aguardando: ["vencido", "enviado"],
      aprovados: ["aprovado"],
      perdidos: ["recusado", "descartado"],
    });
  });
});

describe("itens digitados", () => {
  test("ida e volta em pt-BR", () => {
    const item = { description: "Tubo", quantity: 1250.5, unit: "m", unitCents: 123_456, kind: "labor" as const };
    const draft = toItemDraft(item);
    expect(draft).toMatchObject({ quantity: "1.250,5", price: "1.234,56" });
    expect(fromItemDraft(draft)).toEqual(item);
  });

  test("preço em branco fica por preencher; quantidade ilegível não passa por 1", () => {
    expect(fromItemDraft({ ...emptyItem(), quantity: "abc" })).toMatchObject({
      quantity: 0,
      unitCents: null,
    });
  });
});

const asked = {
  number: 7,
  reference: null,
  address: "Rua Inventada, 100",
  problem: "AC-03: compressor travado",
  service: "Trocar o compressor",
  pricing: "items" as const,
  closedCents: null,
  items: [{ description: "Compressor", quantity: 2, unit: "un", unitCents: 92_500 }],
};

test("a mensagem ao cliente leva o problema, o total e o link", () => {
  const visit = { number: 3, at: new Date(2027, 0, 15, 9).getTime(), technicianName: null };
  const text = repairQuoteMessage({ ...asked, visit }, "https://exemplo/orcamento/abc");
  expect(text).toContain("15/01/2027 em Rua Inventada, 100");
  expect(text).toContain("AC-03: compressor travado");
  expect(text.replace(/\u00a0/g, " ")).toContain("R$ 1.850,00 (orçamento OR 0007)");
  expect(text).toContain("https://exemplo/orcamento/abc");
});

test("sem visita, a mensagem leva o serviço, o preço fechado e o número da RLP", () => {
  const text = repairQuoteMessage(
    { ...asked, visit: null, reference: "27.00001PRC", pricing: "closed", closedCents: 98_000 },
    "https://exemplo/orcamento/abc"
  );
  expect(text).not.toContain("visita");
  expect(text).toContain("Trocar o compressor");
  expect(text.replace(/\u00a0/g, " ")).toContain("R$ 980,00 (orçamento 27.00001PRC)");
});

test("com preço fechado, item escondido pela metade não impede de salvar", () => {
  const whole = { ...emptyItem(), description: "Compressor", price: "100" };
  const half = { ...emptyItem(), price: "50" };
  expect(filledItems([whole, half, emptyItem()], "closed")).toHaveLength(1);
  expect(filledItems([whole, half, emptyItem()], "items")).toHaveLength(2);
});

test("valor ilegível não é o mesmo que em branco", () => {
  expect(["", " ", "0", "1.350,00"].filter(isUnreadablePrice)).toEqual([]);
  expect(["-", "abc", "-5"].filter(isUnreadablePrice)).toHaveLength(3);
});
