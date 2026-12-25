import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { describe, expect, test } from "vitest";

import {
  applyClosedValue,
  approvalTotals,
  initialApprovalForm,
  parseApprovalForm,
  type ApprovalForm,
} from "./approval-form";

const SHEETS = [
  { name: "Exaustão", materialCents: 60, laborCents: 40, extrasEachCents: 5, proposalCents: 200_000 },
  { name: "Elétrica", materialCents: 50, laborCents: 50, extrasEachCents: 0, proposalCents: 100_000 },
  { name: "Vazia", materialCents: 0, laborCents: 0, extrasEachCents: 0, proposalCents: 0 },
];
const takeoffId = "t1" as Id<"takeoffs">;

const form = (changes: Partial<ApprovalForm> = {}): ApprovalForm => ({
  ...initialApprovalForm({
    sheets: SHEETS,
    projectId: null,
    name: "Edifício Aurora",
    legacyNumber: 1822,
    customerId: "c1",
  }),
  ...changes,
});
const parse = (changes: Partial<ApprovalForm> = {}, hasBaseContract = false) =>
  parseApprovalForm(form(changes), SHEETS, { takeoffId, hasBaseContract });

describe("formulário de aprovação", () => {
  test("sem mexer em nada, aprova o orçamento inteiro numa obra nova", () => {
    expect(parse()).toEqual({
      ok: true,
      args: {
        takeoffId,
        target: { kind: "new", name: "Edifício Aurora", legacyNumber: 1822, customerId: "c1" },
        contract: { kind: "base" },
        sheets: [
          { name: "Exaustão", saleCents: 200_000 },
          { name: "Elétrica", saleCents: 100_000 },
        ],
      },
    });
    expect(approvalTotals(form(), SHEETS)).toEqual({
      approvedCount: 2,
      saleCents: 300_000,
      materialsCents: 170_000,
    });
  });

  test("o valor fechado se divide só entre o que foi aprovado", () => {
    const closed = applyClosedValue(form(), SHEETS, 270_001);
    expect(closed.sheets["Exaustão"]!.sale).toBe("1.800,01");
    expect(closed.sheets["Elétrica"]!.sale).toBe("900,00");
    expect(closed.sheets["Vazia"]!.approved).toBe(false);
  });

  test("obra com contrato: aditivo quando escolhido, senão não cria contrato", () => {
    const projectId = "p1" as Id<"projects">;
    const existing = { target: "existing" as const, projectId };
    expect(parse({ ...existing, parentContractId: "k1" }, true)).toMatchObject({
      args: { contract: { kind: "addendum", parentContractId: "k1" } },
    });
    expect(parse(existing, true)).toMatchObject({ args: { contract: { kind: "none" } } });
    expect(parse(existing)).toMatchObject({ args: { contract: { kind: "base" } } });
  });

  test("diz o que falta", () => {
    expect(parse({ customerId: "" })).toEqual({ ok: false, error: "Escolha o cliente" });
    expect(parse({ legacyNumber: "" })).toEqual({ ok: false, error: "Informe o número da obra" });
    expect(parse({ sheets: {} })).toMatchObject({ error: "Marque o que o cliente aprovou" });
    expect(parse({ sheets: { Elétrica: { approved: true, sale: "10.5" } } })).toMatchObject({
      error: 'Informe o valor fechado de "Elétrica"',
    });
    expect(parse({ materials: "9.999,00" })).toMatchObject({
      error: "O material não pode passar do valor do contrato",
    });
    expect(parse({ retention: "150" })).toMatchObject({ error: "Retenção entre 0 e 100%" });
  });
});
