import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { setup, withUser, runInPonto } from "./helpers";

// Marcação sem internet: a hora é a do aparelho (a do AFD, com o indicador
// off-line), e o servidor confere o relógio do aparelho com a referência que
// o app manda (`@upcraft/ponto/clockSync`), sem mudar nem recusar nada.

const DAY = "2026-03-10";
const at = (label: string) => Date.parse(`${DAY}T${label}-03:00`);
const MIN = 60_000;
const POS = { latitude: -23.5290093, longitude: -46.6738077 };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Envio da fila: 09:00 reais.
  vi.setSystemTime(at("09:00:00"));
});
afterEach(() => {
  vi.useRealTimers();
});

async function seed() {
  const t = setup();
  const worker = await withUser(t, {
    clerkId: "worker-1",
    name: "Edilson Bispo",
    roles: ["qr_operator"],
    permissionGrants: ["ponto.registrar"],
  });
  const hr = await withUser(t, { clerkId: "hr-1", name: "RH", roles: ["rh"] });
  await hr.mutation(api.timeClock.updateTimeClockSettings, { duplicateWindowMinutes: 0 });
  const userId = await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", "worker-1"))
      .unique();
    return user!._id;
  });
  return { t, worker, hr, userId };
}

/**
 * Referência de um app que conferiu o relógio às 06:50 reais (aparelho
 * `offsetMs` atrasado), marcou às 07:00 reais e enviou agora, sem reabrir.
 */
function evidence(offsetMs: number) {
  return {
    runtimeId: "run-1",
    capturedElapsedMs: 10 * MIN,
    sentAt: Date.now() - offsetMs,
    sentElapsedMs: 10 * MIN + 60 * MIN,
    sentRuntimeId: "run-1",
    sample: {
      offsetMs,
      uncertaintyMs: 150,
      serverAt: at("06:50:00"),
      elapsedMs: 0,
      runtimeId: "run-1",
    },
  };
}

describe("relógio do aparelho nas marcações sem internet", () => {
  test("relógio 5 min atrasado: hora declarada mantida, real estimada e alerta", async () => {
    const { t, worker, hr, userId } = await seed();
    const declared = at("06:55:00");
    const receipt = await worker.mutation(api.timeClockPunch.register, {
      clientPunchId: "late-clock",
      capturedAt: declared,
      offline: true,
      clockEvidence: evidence(5 * MIN),
      ...POS,
    });
    // A marcação é a hora do aparelho (o AFD grava assim, como off-line).
    expect(receipt.punchedAt).toBe(declared);
    expect(receipt.timeLabel).toBe("06:55");
    expect(receipt.flags).toEqual(["device_clock"]);
    const stored = await runInPonto(t, (ctx) => ctx.db.get("clockPunches", receipt.punchId));
    expect(stored?.clockCheck).toMatchObject({
      status: "skewed",
      estimatedAt: at("07:00:00"),
      deviceSkewMs: -5 * MIN,
      uncertaintyMs: 150,
    });
    expect(stored?.clockEvidence?.sample?.offsetMs).toBe(5 * MIN);

    // O RH vê a hora estimada no dia da pessoa e a contagem no mês.
    const day = await hr.query(api.timeClock.getPersonDay, { userId, date: DAY, today: DAY });
    expect(day.day.items[0]?.clockCheck).toEqual({
      status: "skewed",
      reason: null,
      estimatedTimeLabel: "07:00:00",
      deviceSkewMs: -5 * MIN,
    });
    const month = await hr.query(api.timeClock.getMonthIntegrity, { year: 2026, month: 3 });
    expect(month.offlineClock).toEqual({ total: 1, ok: 0, skewed: 1, changed: 0, unverified: 0 });
    expect(month.people[0]?.flags).toEqual([{ flag: "device_clock", count: 1 }]);
  });

  test("relógio certo: conferido, sem alerta", async () => {
    const { t, worker } = await seed();
    const receipt = await worker.mutation(api.timeClockPunch.register, {
      clientPunchId: "good-clock",
      capturedAt: at("07:00:00"),
      offline: true,
      clockEvidence: evidence(0),
      ...POS,
    });
    expect(receipt.flags).toEqual([]);
    const stored = await runInPonto(t, (ctx) => ctx.db.get("clockPunches", receipt.punchId));
    expect(stored?.clockCheck).toMatchObject({ status: "ok", deviceSkewMs: 0 });
  });

  test("relógio atrasado só para marcar: mexido, mas a marcação entra igual", async () => {
    const { t, worker } = await seed();
    // Conferido certo e enviado certo, mas a marcação diz 05:30: antes da
    // conferência das 06:50.
    const receipt = await worker.mutation(api.timeClockPunch.register, {
      clientPunchId: "moved-clock",
      capturedAt: at("05:30:00"),
      offline: true,
      clockEvidence: evidence(0),
      ...POS,
    });
    expect(receipt.punchedAt).toBe(at("05:30:00"));
    expect(receipt.flags).toEqual(["device_clock"]);
    const stored = await runInPonto(t, (ctx) => ctx.db.get("clockPunches", receipt.punchId));
    expect(stored?.clockCheck).toMatchObject({ status: "changed", reason: "out_of_bounds" });
  });

  test("app reaberto sem conferência anterior e relógio certo: não conferido, sem alerta", async () => {
    const { t, worker, hr } = await seed();
    const receipt = await worker.mutation(api.timeClockPunch.register, {
      clientPunchId: "no-ref",
      capturedAt: at("07:00:00"),
      offline: true,
      clockEvidence: { ...evidence(0), sample: undefined, sentRuntimeId: "run-2" },
      ...POS,
    });
    expect(receipt.flags).toEqual([]);
    const stored = await runInPonto(t, (ctx) => ctx.db.get("clockPunches", receipt.punchId));
    expect(stored?.clockCheck).toMatchObject({ status: "unverified", reason: "no_reference" });
    const month = await hr.query(api.timeClock.getMonthIntegrity, { year: 2026, month: 3 });
    expect(month.offlineClock.unverified).toBe(1);
    expect(month.people[0]?.clockUnverified).toBe(1);
  });

  test("versão antiga do app (sem referência): como antes, e o RH vê 'não conferido'", async () => {
    const { t, worker, hr, userId } = await seed();
    const receipt = await worker.mutation(api.timeClockPunch.register, {
      clientPunchId: "old-app",
      capturedAt: at("07:00:00"),
      offline: true,
      ...POS,
    });
    expect(receipt.punchedAt).toBe(at("07:00:00"));
    expect(receipt.flags).toEqual([]);
    const stored = await runInPonto(t, (ctx) => ctx.db.get("clockPunches", receipt.punchId));
    expect(stored?.clockEvidence).toBeUndefined();
    expect(stored?.clockCheck).toMatchObject({ status: "unverified", reason: "no_evidence" });
    const day = await hr.query(api.timeClock.getPersonDay, { userId, date: DAY, today: DAY });
    expect(day.day.items[0]?.clockCheck).toEqual({
      status: "unverified",
      reason: "no_evidence",
      estimatedTimeLabel: null,
      deviceSkewMs: null,
    });
  });

  test("referência malformada não recusa a marcação", async () => {
    const { t, worker } = await seed();
    const receipt = await worker.mutation(api.timeClockPunch.register, {
      clientPunchId: "nan",
      capturedAt: at("07:00:00"),
      offline: true,
      clockEvidence: { ...evidence(0), capturedElapsedMs: Number.NaN },
      ...POS,
    });
    const stored = await runInPonto(t, (ctx) => ctx.db.get("clockPunches", receipt.punchId));
    expect(stored?.clockEvidence).toBeUndefined();
    expect(stored?.clockCheck?.reason).toBe("no_evidence");
  });

  test("marcação com internet: vale a hora do servidor, referência ignorada", async () => {
    const { t, worker, hr, userId } = await seed();
    const receipt = await worker.mutation(api.timeClockPunch.register, {
      clientPunchId: "online",
      capturedAt: Date.now(),
      clockEvidence: evidence(5 * MIN),
      ...POS,
    });
    expect(receipt.punchedAt).toBe(Date.now());
    expect(receipt.flags).toEqual([]);
    const stored = await runInPonto(t, (ctx) => ctx.db.get("clockPunches", receipt.punchId));
    expect(stored?.clockCheck).toBeUndefined();
    expect(stored?.clockEvidence).toBeUndefined();
    const day = await hr.query(api.timeClock.getPersonDay, { userId, date: DAY, today: DAY });
    expect(day.day.items[0]?.clockCheck).toBeNull();
  });
});
