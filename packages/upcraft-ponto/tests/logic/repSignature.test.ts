import { describe, expect, test } from "vitest";
import {
  canSignWith,
  detachedSignatureFileName,
  signingCertificateNotes,
  unsignedWarning,
  type SigningCertificateStatus,
} from "../../src/logic/repSignature";

const BASE: SigningCertificateStatus = {
  state: "valid",
  holderName: "UPCRAFTCREW",
  holderDocument: "11444777000161",
  issuerName: "AC Teste",
  serialNumber: "0a",
  notBefore: Date.parse("2026-01-01T12:00:00Z"),
  notAfter: Date.parse("2027-01-10T12:00:00Z"),
  daysLeft: 20,
  icpBrasil: true,
  selfSigned: false,
};

describe("assinatura do REP-P", () => {
  test("só válido e perto de vencer assinam", () => {
    expect(canSignWith("valid")).toBe(true);
    expect(canSignWith("expiring")).toBe(true);
    for (const state of ["missing", "invalid", "expired", "not_yet_valid"] as const) {
      expect(canSignWith(state)).toBe(false);
    }
  });

  test("aviso de arquivo sem assinatura por estado", () => {
    expect(unsignedWarning({ ...BASE, state: "valid" })).toBeNull();
    expect(unsignedWarning({ ...BASE, state: "missing" })).toBe(
      "Arquivo sem assinatura: o certificado do desenvolvedor não está configurado"
    );
    expect(unsignedWarning({ ...BASE, state: "expired" })).toBe(
      "Arquivo sem assinatura: o certificado do desenvolvedor venceu em 10/01/2027"
    );
  });

  test("avisos para o RH: vencimento próximo e certificado que não é ICP-Brasil", () => {
    expect(signingCertificateNotes({ ...BASE, state: "expiring" })[0]).toContain("vence em 10/01/2027 (20 dia(s))");
    expect(signingCertificateNotes({ ...BASE, selfSigned: true, icpBrasil: false })).toEqual([
      "Certificado autoassinado: serve só para teste, a assinatura não vale como ICP-Brasil.",
    ]);
    expect(signingCertificateNotes({ ...BASE, state: "missing" })).toEqual([
      "Os arquivos saem sem assinatura: o certificado do desenvolvedor não está configurado",
    ]);
  });

  test("o .p7s tem o nome do arquivo mais .p7s", () => {
    expect(detachedSignatureFileName("AFD_11222333000181.txt")).toBe("AFD_11222333000181.txt.p7s");
  });
});
