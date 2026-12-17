import { describe, expect, test } from "vitest";
import {
  PUNCH_RECEIPT_TITLE,
  punchReceiptDateTime,
  punchReceiptMissing,
  punchReceiptRows,
  punchReceiptText,
  type PunchReceiptData,
} from "../../src/logic/punchReceipt";

const data: PunchReceiptData = {
  nsr: 27,
  employerName: "RLP Engenharia Ltda",
  employerDocument: "11222333000181",
  employerCnoOrCaepf: null,
  serviceLocation: "Obra Pinheiros",
  employeeName: "Edilson Bispo",
  employeeCpf: "52998224725",
  punchedAt: Date.parse("2026-03-10T07:02:41-03:00"),
  inpiNumber: "5120260012345",
  hash: "ef1071f9fec1e64ff2368d651cd9e8604ec21432958b453a5291b0ebd4d5fbad",
};

describe("comprovante de registro de ponto", () => {
  test("todos os itens do art. 79, na ordem, com o título", () => {
    expect(punchReceiptRows(data).map((row) => [row.label, row.value])).toEqual([
      ["NSR", "000000027"],
      ["Empregador", "RLP Engenharia Ltda"],
      ["CNPJ do empregador", "11.222.333/0001-81"],
      ["Local", "Obra Pinheiros"],
      ["Trabalhador", "Edilson Bispo"],
      ["CPF do trabalhador", "529.982.247-25"],
      ["Data e hora", "10/03/2026 07:02 (UTC-03:00)"],
      ["Registro no INPI", "5120260012345"],
      ["Código hash (SHA-256)", data.hash],
    ]);
    expect(punchReceiptText(data).split("\n")[0]).toBe(PUNCH_RECEIPT_TITLE);
    expect(PUNCH_RECEIPT_TITLE).toBe("Comprovante de Registro de Ponto do Trabalhador");
    expect(punchReceiptMissing(data)).toEqual([]);
  });

  test("CNO e empregador pessoa física", () => {
    const rows = punchReceiptRows({ ...data, employerDocument: "11144477735", employerCnoOrCaepf: "123456789012" });
    expect(rows.find((row) => row.key === "employerDocument")).toMatchObject({
      label: "CPF do empregador",
      value: "111.444.777-35",
    });
    expect(rows.find((row) => row.key === "employerCnoOrCaepf")).toMatchObject({ label: "CNO" });
  });

  test("o que falta aparece no comprovante e na lista de pendências", () => {
    const partial = { ...data, employerName: null, employeeCpf: null, inpiNumber: null, hash: null };
    expect(punchReceiptMissing(partial)).toHaveLength(4);
    const text = punchReceiptText(partial);
    expect(text).toContain("CPF do trabalhador: Não informado");
    expect(text).toContain("Código hash (SHA-256): Em cálculo");
  });

  test("hora em Brasília, inclusive perto da meia-noite UTC", () => {
    expect(punchReceiptDateTime(Date.parse("2026-03-11T01:10:59Z"))).toBe("10/03/2026 22:10 (UTC-03:00)");
  });
});
