import { Buffer } from "node:buffer";
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { createDetachedCadesSignature } from "../convex/lib/cms";
import { signPdfPades } from "../convex/lib/pades";
import { loadPkcs12 } from "../convex/lib/signingCertificate";
import {
  getSigningCertificateStatus,
  signFiscalFile,
  signPdf,
} from "../convex/model/hr/timeClockSigning";
import {
  createTestCertificate,
  PFX_PASSWORD,
  TEST_CNPJ,
  TEST_HOLDER,
  verifyDetachedCms,
  verifyPades,
  type TestCertificate,
} from "./signingFixtures";

const SIGNING_ENV = [
  "PONTO_SIGNING_PFX_BASE64",
  "PONTO_SIGNING_PFX_BASE64_2",
  "PONTO_SIGNING_PFX_BASE64_3",
  "PONTO_SIGNING_PFX_PASSWORD",
] as const;

function clearSigningEnv() {
  for (const name of SIGNING_ENV) delete process.env[name];
}

function useCertificate(certificate: TestCertificate, password = PFX_PASSWORD) {
  process.env.PONTO_SIGNING_PFX_BASE64 = certificate.pfxBase64;
  process.env.PONTO_SIGNING_PFX_PASSWORD = password;
}

async function samplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  page.drawText("Comprovante", { x: 20, y: 150, size: 12, font: await doc.embedFont(StandardFonts.Helvetica) });
  return await doc.save();
}

let certificate: TestCertificate;
beforeAll(() => {
  certificate = createTestCertificate();
});
afterEach(clearSigningEnv);

describe("certificado A1 (PKCS#12)", () => {
  test("abre o .pfx, acha a chave do e-CNPJ e descreve sem expor a chave", () => {
    const loaded = loadPkcs12(new Uint8Array(Buffer.from(certificate.pfxBase64, "base64")), PFX_PASSWORD);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(Buffer.from(loaded.signer.certificate).equals(Buffer.from(certificate.leafDer))).toBe(true);
    expect(loaded.signer.chain).toHaveLength(1);
    expect(loaded.description).toMatchObject({
      holderName: TEST_HOLDER,
      holderDocument: TEST_CNPJ,
      issuerName: "AC Teste RLP",
      icpBrasil: true,
      selfSigned: false,
    });
  });

  test("abre também o PKCS#12 cifrado com AES (OpenSSL 3)", () => {
    const aes = createTestCertificate({ algorithm: "aes256" });
    expect(loadPkcs12(new Uint8Array(Buffer.from(aes.pfxBase64, "base64")), PFX_PASSWORD).ok).toBe(true);
  });

  test("senha errada ou arquivo qualquer não abre, sem lançar", () => {
    const pfx = new Uint8Array(Buffer.from(certificate.pfxBase64, "base64"));
    expect(loadPkcs12(pfx, "outra").ok).toBe(false);
    expect(loadPkcs12(new Uint8Array([1, 2, 3]), PFX_PASSWORD).ok).toBe(false);
  });
});

describe("CAdES destacado (.p7s)", () => {
  test("SignedData sem conteúdo, SHA-256, certificado e cadeia, signing-certificate-v2 e signing-time", () => {
    const loaded = loadPkcs12(new Uint8Array(Buffer.from(certificate.pfxBase64, "base64")), PFX_PASSWORD);
    if (!loaded.ok) throw new Error("certificado de teste");
    const content = new TextEncoder().encode("0000000001...conteúdo do AFD\r\n");
    const cms = createDetachedCadesSignature(content, loaded.signer, { signingTime: new Date() });
    const parsed = verifyDetachedCms(cms, content);
    expect(parsed.digestAlgorithm).toBe("2.16.840.1.101.3.4.2.1");
    expect(parsed.signatureAlgorithm).toBe("1.2.840.113549.1.1.11");
    expect(parsed.certificates).toHaveLength(2);
    expect(parsed.attributes.has("1.2.840.113549.1.9.5")).toBe(true);
    // Um byte a mais no arquivo e o resumo não confere.
    expect(() => verifyDetachedCms(cms, new TextEncoder().encode("0000000001...conteúdo do AFD\r\n "))).toThrow();
  });
});

describe("PAdES", () => {
  test("ByteRange cobre o arquivo menos o /Contents, CMS confere, ETSI.CAdES.detached sem signing-time", async () => {
    const loaded = loadPkcs12(new Uint8Array(Buffer.from(certificate.pfxBase64, "base64")), PFX_PASSWORD);
    if (!loaded.ok) throw new Error("certificado de teste");
    const signed = await signPdfPades(await samplePdf(), loaded.signer, {
      signingTime: new Date(),
      reason: "Comprovante de Registro de Ponto do Trabalhador",
      name: TEST_HOLDER,
    });
    const parsed = verifyPades(signed);
    expect(parsed.text).toContain("/SubFilter /ETSI.CAdES.detached");
    expect(parsed.text).toContain("/Filter /Adobe.PPKLite");
    expect(parsed.text).toMatch(/\/M \(D:\d{14}/);
    expect(parsed.attributes.has("1.2.840.113549.1.9.5")).toBe(false);
    // O PDF assinado continua um PDF válido, com o campo de assinatura.
    const reopened = await PDFDocument.load(signed);
    expect(reopened.getPageCount()).toBe(1);
    expect(parsed.text).toContain("/FT /Sig");
    // Alterar um byte coberto invalida a assinatura.
    const tampered = signed.slice();
    tampered[20] = tampered[20]! ^ 0xff;
    expect(() => verifyPades(tampered)).toThrow();
  });
});

describe("certificado do REP-P nas variáveis do servidor", () => {
  test("sem variáveis: arquivo sem assinatura e o aviso", async () => {
    const now = Date.now();
    expect(getSigningCertificateStatus(now).state).toBe("missing");
    const file = signFiscalFile(new TextEncoder().encode("AFD"), now);
    expect(file).toEqual({
      signature: null,
      signed: false,
      warning: "Arquivo sem assinatura: o certificado do desenvolvedor não está configurado",
    });
    const pdf = await samplePdf();
    const result = await signPdf(pdf, { reason: "Teste" }, now);
    expect(result.signed).toBe(false);
    expect(result.bytes).toBe(pdf);
  });

  test("com o certificado: .p7s dos bytes exatos e estado válido", () => {
    useCertificate(certificate);
    const now = Date.now();
    const status = getSigningCertificateStatus(now);
    expect(status).toMatchObject({ state: "valid", holderDocument: TEST_CNPJ, holderName: TEST_HOLDER });
    const bytes = new TextEncoder().encode("arquivo AEJ");
    const file = signFiscalFile(bytes, now);
    expect(file.signed).toBe(true);
    verifyDetachedCms(file.signature!, bytes);
  });

  test("base64 dividido em _2 e _3 (limite de 8 KiB por variável)", () => {
    const third = Math.ceil(certificate.pfxBase64.length / 3);
    process.env.PONTO_SIGNING_PFX_BASE64 = certificate.pfxBase64.slice(0, third);
    process.env.PONTO_SIGNING_PFX_BASE64_2 = `${certificate.pfxBase64.slice(third, 2 * third)}\n`;
    process.env.PONTO_SIGNING_PFX_BASE64_3 = certificate.pfxBase64.slice(2 * third);
    process.env.PONTO_SIGNING_PFX_PASSWORD = PFX_PASSWORD;
    expect(getSigningCertificateStatus(Date.now()).state).toBe("valid");
  });

  test("senha errada: inválido e sem assinatura", () => {
    useCertificate(certificate, "errada");
    const now = Date.now();
    expect(getSigningCertificateStatus(now).state).toBe("invalid");
    expect(signFiscalFile(new Uint8Array([1]), now).warning).toContain("não pôde ser lido");
  });

  test("vencido não assina; perto de vencer assina e avisa", () => {
    const now = Date.now();
    useCertificate(createTestCertificate({ notBefore: now - 400 * 86_400_000, notAfter: now - 86_400_000 }));
    expect(getSigningCertificateStatus(now).state).toBe("expired");
    const expired = signFiscalFile(new Uint8Array([1]), now);
    expect(expired.signed).toBe(false);
    expect(expired.warning).toContain("venceu em");

    useCertificate(createTestCertificate({ notAfter: now + 10 * 86_400_000 }));
    const status = getSigningCertificateStatus(now);
    expect(status.state).toBe("expiring");
    expect([9, 10]).toContain(status.daysLeft);
    expect(signFiscalFile(new Uint8Array([1]), now).signed).toBe(true);
  });
});
