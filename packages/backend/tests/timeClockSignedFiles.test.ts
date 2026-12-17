import { REP_SIGNATURE_LINE } from "@upcraft/ponto/repFiles";
import { Buffer } from "node:buffer";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { setup, withUser } from "./helpers";
import {
  concatChunks,
  createTestCertificate,
  PFX_PASSWORD,
  TEST_CNPJ,
  verifyDetachedCms,
  verifyPades,
  type TestCertificate,
} from "@upcraft/ponto/testing/signing";

const DAY = "2026-03-10";
const CPF = "52998224725";
const OTHER_CPF = "11144477735";
const POS = { latitude: -23.5290093, longitude: -46.6738077 };
const MONTH = { from: "2026-03-01", to: "2026-03-31" };
const IDENTITY = {
  employerDocument: "11.222.333/0001-81",
  employerName: "RLP Engenharia Ltda",
  cnoOrCaepf: null,
  serviceLocation: "Rua das Obras, 100 - São Paulo/SP",
  inpiNumber: "BR512026001234-5",
  developerDocument: TEST_CNPJ,
  developerName: "UpCraftCrew Tecnologia Ltda",
  developerEmail: "ti@example.com",
};

function setClock(date: string, label: string) {
  vi.setSystemTime(Date.parse(`${date}T${label}:00-03:00`));
}

let certificate: TestCertificate;
beforeAll(() => {
  certificate = createTestCertificate({
    notBefore: Date.parse("2026-01-01T00:00:00Z"),
    notAfter: Date.parse("2027-12-31T00:00:00Z"),
  });
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  setClock(DAY, "07:00");
  process.env.PONTO_SIGNING_PFX_BASE64 = certificate.pfxBase64;
  process.env.PONTO_SIGNING_PFX_PASSWORD = PFX_PASSWORD;
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.PONTO_SIGNING_PFX_BASE64;
  delete process.env.PONTO_SIGNING_PFX_PASSWORD;
});

async function userIdOf(t: ReturnType<typeof setup>, clerkId: string) {
  return await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", clerkId))
      .unique();
    return user!._id;
  });
}

async function seed() {
  const t = setup();
  const worker = await withUser(t, { clerkId: "worker-1", name: "Edilson Bispo", roles: ["qr_operator"] });
  const other = await withUser(t, { clerkId: "worker-2", name: "Outra Pessoa", roles: ["qr_operator"] });
  const hr = await withUser(t, { clerkId: "hr-1", name: "RH", roles: ["rh"] });
  const workerId = await userIdOf(t, "worker-1");
  const otherId = await userIdOf(t, "worker-2");
  await t.run(async (ctx) => {
    await ctx.db.insert("projects", {
      name: "Obra A",
      floors: [],
      createdAt: Date.now(),
      geofence: { ...POS, radiusMeters: 300 },
    });
  });
  await hr.mutation(api.timeClockFiles.saveRepIdentity, IDENTITY);
  for (const [userId, cpf] of [
    [workerId, CPF],
    [otherId, OTHER_CPF],
  ] as const) {
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId, cpf });
    await hr.mutation(api.timeClock.setClocksIn, { userId, enabled: true });
  }
  return { t, worker, other, hr, workerId };
}
type Seeded = Awaited<ReturnType<typeof seed>>;

async function punch(person: Seeded["worker"], label: string) {
  setClock(DAY, label);
  return await person.mutation(api.timeClockPunch.register, {
    clientPunchId: `${DAY}-${label}`,
    capturedAt: Date.now(),
    ...POS,
  });
}

describe("REP-P: comprovante em PDF assinado (PAdES)", () => {
  test("a pessoa baixa o próprio, assinado; o de outra pessoa não; o RH baixa qualquer um", async () => {
    const { worker, other, hr } = await seed();
    const receipt = await punch(worker, "07:02");
    setClock(DAY, "07:10");

    const own = await worker.action(api.timeClockSigning.receiptPdf, { punchId: receipt.punchId });
    expect(own).toMatchObject({ signed: true, warning: null });
    expect(own.fileName).toBe(`comprovante-ponto-${DAY}-NSR${String(receipt.nsr).padStart(9, "0")}.pdf`);
    const pdf = new Uint8Array(own.bytes);
    const parsed = verifyPades(pdf);
    expect(Buffer.from(parsed.certificates[0]!).length).toBeGreaterThan(0);
    expect(parsed.text).toContain("/SubFilter /ETSI.CAdES.detached");

    await expect(other.action(api.timeClockSigning.receiptPdf, { punchId: receipt.punchId })).rejects.toThrow(
      "Marcação não encontrada"
    );
    const byHr = await hr.action(api.timeClockSigning.receiptPdf, { punchId: receipt.punchId });
    expect(byHr.signed).toBe(true);
  });

  test("sem o certificado o PDF sai do mesmo jeito, sem assinatura e com o aviso", async () => {
    const { worker } = await seed();
    const receipt = await punch(worker, "07:02");
    delete process.env.PONTO_SIGNING_PFX_BASE64;
    const result = await worker.action(api.timeClockSigning.receiptPdf, { punchId: receipt.punchId });
    expect(result.signed).toBe(false);
    expect(result.warning).toBe("Arquivo sem assinatura: o certificado do desenvolvedor não está configurado");
    const text = Buffer.from(result.bytes).toString("latin1");
    expect(text.startsWith("%PDF-")).toBe(true);
    expect(text).not.toContain("/ByteRange");
  });
});

describe("REP-P: AFD e AEJ com .p7s destacado (CAdES)", () => {
  test("o .p7s cobre exatamente os bytes do AFD entregue", async () => {
    const { worker, hr } = await seed();
    await punch(worker, "07:02");
    await punch(worker, "12:00");
    setClock("2026-04-02", "09:00");

    const afd = await hr.action(api.timeClockSigning.afdFile, MONTH);
    expect(afd.signed).toBe(true);
    expect(afd.signatureFileName).toBe(`${afd.fileName}.p7s`);
    const bytes = concatChunks(afd.chunks);
    const text = Buffer.from(bytes).toString("latin1");
    expect(text.trimEnd().endsWith(REP_SIGNATURE_LINE.trimEnd())).toBe(true);
    expect(afd.recordCount).toBeGreaterThanOrEqual(2);
    verifyDetachedCms(new Uint8Array(afd.signature!), bytes);
  });

  test("o AEJ também sai assinado; sem certificado, sem .p7s e com o aviso", async () => {
    const { worker, hr } = await seed();
    await punch(worker, "07:02");
    await punch(worker, "17:00");
    setClock("2026-04-02", "09:00");

    const aej = await hr.action(api.timeClockSigning.aejFile, MONTH);
    if (aej.status !== "ready") throw new Error("AEJ deveria estar pronto");
    expect(aej.peopleCount).toBe(1);
    verifyDetachedCms(new Uint8Array(aej.signature!), concatChunks(aej.chunks));

    delete process.env.PONTO_SIGNING_PFX_BASE64;
    const unsigned = await hr.action(api.timeClockSigning.afdFile, MONTH);
    expect(unsigned).toMatchObject({
      signed: false,
      signature: null,
      warning: "Arquivo sem assinatura: o certificado do desenvolvedor não está configurado",
    });
  });

  test("quem não é do RH não baixa os arquivos fiscais nem vê o certificado", async () => {
    const { worker } = await seed();
    await expect(worker.action(api.timeClockSigning.afdFile, MONTH)).rejects.toThrow();
    await expect(worker.action(api.timeClockSigning.aejFile, MONTH)).rejects.toThrow();
    await expect(worker.action(api.timeClockSigning.certificateStatus, {})).rejects.toThrow();
  });
});

describe("REP-P: certificado em Configurações e espelho assinado", () => {
  test("o RH vê titular, CNPJ e validade, nunca a chave", async () => {
    const { hr } = await seed();
    const status = await hr.action(api.timeClockSigning.certificateStatus, {});
    expect(status).toMatchObject({ state: "valid", holderDocument: TEST_CNPJ, icpBrasil: true, selfSigned: false });
    expect(JSON.stringify(status)).not.toContain(certificate.pfxBase64.slice(0, 40));
  });

  test("o PDF do espelho sai assinado em PAdES", async () => {
    const { worker } = await seed();
    await punch(worker, "07:02");
    setClock("2026-04-02", "09:00");
    const sheet = await worker.action(api.timeClockSheet.sheetPdf, { year: 2026, month: 3 });
    expect(sheet.signed).toBe(true);
    verifyPades(new Uint8Array(sheet.bytes));
  });
});
