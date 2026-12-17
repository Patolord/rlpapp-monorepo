import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import {
  BULK_MIN_PEOPLE,
  informedTimeSignals,
  type InformedTime,
} from "../convex/model/hr/timeClockIntegrity";
import { buildPunchHash, PUNCH_EMPLOYER_ID } from "../convex/model/hr/timeClockPunch";
import { setup, withUser } from "./helpers";

const DAY = "2026-03-10";
function setClock(date: string, label: string) {
  vi.setSystemTime(Date.parse(`${date}T${label}:00-03:00`));
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  setClock(DAY, "07:02");
});
afterEach(() => {
  vi.useRealTimers();
});

const POS = { latitude: -23.5290093, longitude: -46.6738077 };

async function seed() {
  const t = setup();
  const worker = await withUser(t, {
    clerkId: "worker-1",
    name: "Edilson Bispo",
    roles: ["qr_operator"],
    permissionGrants: ["ponto.registrar"],
  });
  const hr = await withUser(t, { clerkId: "hr-1", name: "RH", roles: ["rh"] });
  await t.run(async (ctx) => {
    await ctx.db.insert("projects", {
      name: "Obra A",
      floors: [],
      createdAt: Date.now(),
      geofence: { ...POS, radiusMeters: 300 },
    });
  });
  return { t, worker, hr };
}

/** Três marcações do mesmo dia (07:02, 12:00, 13:00). */
async function punchDay(worker: Awaited<ReturnType<typeof seed>>["worker"]) {
  const receipts = [];
  for (const [index, label] of ["07:02", "12:00", "13:00"].entries()) {
    setClock(DAY, label);
    receipts.push(
      await worker.mutation(api.timeClockPunch.register, {
        clientPunchId: `p${index}`,
        capturedAt: Date.now(),
        ...POS,
      })
    );
  }
  return receipts;
}

async function verifyAll(hr: Awaited<ReturnType<typeof seed>>["hr"]) {
  return await hr.query(api.timeClock.verifyPunchChain, { fromNsr: 1 });
}

describe("ponto: cadeia de hashes", () => {
  test("cada marcação aponta para a anterior e a cadeia confere", async () => {
    const { t, worker, hr } = await seed();
    const [a, b, c] = await punchDay(worker);
    const stored = await t.run(async (ctx) =>
      Promise.all([a!, b!, c!].map((receipt) => ctx.db.get("clockPunches", receipt.punchId)))
    );
    expect(stored.map((punch) => punch?.hashVersion)).toEqual([2, 2, 2]);
    expect(stored[0]?.prevHash).toBe("");
    expect(stored[1]?.prevHash).toBe(stored[0]?.hash);
    expect(stored[2]?.prevHash).toBe(stored[1]?.hash);
    // O comprovante mostra o hash do registro "7" do AFD, não o interno.
    expect([a!.hash, b!.hash, c!.hash]).toEqual(stored.map((punch) => punch?.afdHash));
    expect(a!.hash).not.toBe(stored[0]?.hash);

    const check = await verifyAll(hr);
    expect(check).toMatchObject({
      checked: 3,
      legacy: 0,
      afdPending: 0,
      lastNsr: 3,
      lastHash: stored[2]?.hash,
      nextNsr: null,
    });
    expect(check.issues).toEqual([]);
  });

  test("marcação alterada no banco quebra o hash; apagada deixa buraco no NSR", async () => {
    const { t, worker, hr } = await seed();
    const [a, b, c] = await punchDay(worker);

    // Alguém muda a posição gravada direto no banco.
    await t.run((ctx) => ctx.db.patch("clockPunches", a!.punchId, { latitude: -23.6 }));
    expect((await verifyAll(hr)).issues).toEqual([
      expect.objectContaining({ kind: "hash_mismatch", nsr: 1, personName: "Edilson Bispo" }),
    ]);

    // E apaga a do meio.
    await t.run((ctx) => ctx.db.delete("clockPunches", b!.punchId));
    const kinds = (await verifyAll(hr)).issues.map((issue) => [issue.kind, issue.nsr, issue.toNsr]);
    expect(kinds).toEqual([
      ["hash_mismatch", 1, null],
      ["gap", 2, 2],
    ]);

    // Apagar a última não deixa buraco no meio, mas fica abaixo do contador.
    await t.run((ctx) => ctx.db.delete("clockPunches", c!.punchId));
    const tail = (await verifyAll(hr)).issues.filter((issue) => issue.kind === "gap");
    expect(tail.map((issue) => [issue.nsr, issue.toNsr])).toEqual([[2, 3]]);
  });

  test.each([{ date: "2026-04-10" }, { timeLabel: "17:00" }])(
    "confere a data e a hora exibidas mesmo quando o hash continua válido (%j)",
    async (change) => {
      const { t, worker, hr } = await seed();
      const [a] = await punchDay(worker);
      await t.run((ctx) => ctx.db.patch("clockPunches", a!.punchId, change));
      expect((await verifyAll(hr)).issues).toEqual([
        expect.objectContaining({ kind: "time_mismatch", nsr: 1 }),
      ]);
    }
  );

  test("hash recalculado por quem alterou não fecha o elo com a seguinte", async () => {
    const { t, worker, hr } = await seed();
    const [a] = await punchDay(worker);
    // Quem altera a marcação e também troca o hash dela deixa a seguinte
    // apontando para o hash antigo.
    await t.run((ctx) =>
      ctx.db.patch("clockPunches", a!.punchId, { hashVersion: undefined, hash: "f".repeat(64) })
    );
    const kinds = (await verifyAll(hr)).issues.map((issue) => [issue.kind, issue.nsr]);
    expect(kinds).toEqual([
      ["hash_mismatch", 1],
      ["broken_link", 2],
    ]);
  });

  test("marcações antigas (hash sem cadeia) conferem e a cadeia continua depois delas", async () => {
    const { t, worker, hr } = await seed();
    const legacyHash = await t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_clerkId", (q) => q.eq("clerkId", "worker-1"))
        .unique();
      const punchedAt = Date.parse(`2026-03-09T07:00:00-03:00`);
      const hash = buildPunchHash({
        nsr: 1,
        employerId: PUNCH_EMPLOYER_ID,
        personId: user!._id,
        punchedAt,
      });
      await ctx.db.insert("clockPunches", {
        userId: user!._id,
        personName: user!.name,
        clientPunchId: "legacy",
        date: "2026-03-09",
        punchedAt,
        timeLabel: "07:00",
        geofenceStatus: "not_controlled",
        capturedAt: punchedAt,
        offline: false,
        nsr: 1,
        hash,
      });
      await ctx.db.insert("timeClockCounters", { key: "nsr", value: 1 });
      return hash;
    });
    const receipt = await worker.mutation(api.timeClockPunch.register, {
      clientPunchId: "new",
      capturedAt: Date.now(),
      ...POS,
    });
    expect(receipt.nsr).toBe(2);
    const stored = await t.run((ctx) => ctx.db.get("clockPunches", receipt.punchId));
    expect(stored?.prevHash).toBe(legacyHash);
    const check = await verifyAll(hr);
    expect(check).toMatchObject({ checked: 2, legacy: 1, issues: [] });
    await t.run(async (ctx) => {
      const first = await ctx.db.query("clockPunches").withIndex("by_nsr").first();
      await ctx.db.patch("clockPunches", first!._id, { date: "2026-04-09" });
    });
    expect((await verifyAll(hr)).issues).toEqual([
      expect.objectContaining({ kind: "time_mismatch", nsr: 1 }),
    ]);
  });

  test("a conferência anda em lotes", async () => {
    const { worker, hr } = await seed();
    await punchDay(worker);
    const first = await hr.query(api.timeClock.verifyPunchChain, { fromNsr: 1, limit: 2 });
    expect(first).toMatchObject({ checked: 2, nextNsr: 3, issues: [] });
    const second = await hr.query(api.timeClock.verifyPunchChain, { fromNsr: 3, limit: 2 });
    expect(second).toMatchObject({ checked: 1, nextNsr: null, issues: [] });
  });

  test("NSR repetido no fim de um lote é apontado antes de passar ao próximo", async () => {
    const { t, worker, hr } = await seed();
    const [, b] = await punchDay(worker);
    // Cópia da marcação de NSR 2: com lotes de 2, ela fica de fora do primeiro.
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...copy } = (await ctx.db.get("clockPunches", b!.punchId))!;
      void _id;
      void _creationTime;
      await ctx.db.insert("clockPunches", { ...copy, clientPunchId: "copia" });
    });
    const first = await hr.query(api.timeClock.verifyPunchChain, { fromNsr: 1, limit: 2 });
    expect(first.nextNsr).toBe(3);
    expect(first.issues).toEqual([expect.objectContaining({ kind: "duplicate_nsr", nsr: 2 })]);
  });

  test("só quem vê o ponto confere a cadeia e a integridade do mês", async () => {
    const { worker } = await seed();
    await expect(worker.query(api.timeClock.verifyPunchChain, { fromNsr: 1 })).rejects.toThrow();
    await expect(
      worker.query(api.timeClock.getMonthIntegrity, { year: 2026, month: 3 })
    ).rejects.toThrow();
  });
});

describe("ponto: integridade do mês", () => {
  test("selo, marcações com alerta e horários informados demais", async () => {
    const { t, worker, hr } = await seed();
    const userId = await t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_clerkId", (q) => q.eq("clerkId", "worker-1"))
        .unique();
      return user!._id;
    });

    // Uma marcação por dia, sem localização num deles; as saídas, o RH inclui
    // todas às 17:00.
    const dates = ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05"];
    let last = null;
    for (const [index, date] of dates.entries()) {
      setClock(date, "07:05");
      last = await worker.mutation(api.timeClockPunch.register, {
        clientPunchId: `d${index}`,
        capturedAt: Date.now(),
        ...(index === 0 ? {} : POS),
      });
    }
    setClock("2026-03-06", "09:00");
    for (const date of dates) {
      await hr.mutation(api.timeClock.includeMissed, {
        userId,
        date,
        role: "saida",
        minute: 17 * 60,
        reason: "Esqueceu a saída",
      });
    }

    const month = await hr.query(api.timeClock.getMonthIntegrity, { year: 2026, month: 3 });
    const head = await t.run((ctx) => ctx.db.get("clockPunches", last!.punchId));
    expect(month.chainHead).toEqual({ nsr: 4, hash: head!.hash, punchedAt: last!.punchedAt });
    expect(month).toMatchObject({ punchCount: 4, informedCount: 4, flaggedCount: 1 });
    expect(month.people).toEqual([
      {
        userId,
        personName: "Edilson Bispo",
        punches: 4,
        informed: 4,
        informedShare: 0.5,
        flags: [{ flag: "no_location", count: 1 }],
        clockUnverified: 0,
      },
    ]);
    expect(month.signals.map((signal) => [signal.kind, signal.count, signal.timeLabel])).toEqual([
      ["informed_share", 4, null],
      ["same_time_person", 4, "17:00"],
    ]);
    expect(month.signals[1]).toMatchObject({ role: "saida", personNames: ["Edilson Bispo"], dates });
  });
});

describe("ponto: sinais de horário informado", () => {
  const item = (userId: string, date: string, minute: number, origin: InformedTime["origin"] = "rh") =>
    ({ userId, date, role: "saida", minute, origin }) as InformedTime;

  test("o mesmo horário incluído pelo RH para várias pessoas no mesmo dia", () => {
    const informed = ["a", "b", "c"].map((userId) => item(userId, DAY, 17 * 60));
    const counts = new Map([
      ["a", 80],
      ["b", 80],
      ["c", 80],
    ]);
    expect(BULK_MIN_PEOPLE).toBe(3);
    expect(informedTimeSignals(informed, counts)).toEqual([
      {
        kind: "same_time_bulk",
        userIds: ["a", "b", "c"],
        role: "saida",
        minute: 17 * 60,
        dates: [DAY],
        count: 3,
        share: null,
      },
    ]);
    // Pela pessoa (no app), o mesmo horário no mesmo dia não é inclusão em massa.
    expect(
      informedTimeSignals(
        informed.map((entry) => ({ ...entry, origin: "app_manual" as const })),
        counts
      )
    ).toEqual([]);
  });

  test("poucos horários informados ou horários diferentes não viram sinal", () => {
    const counts = new Map([["a", 80]]);
    const varied = ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06"].map(
      (date, index) => item("a", date, 17 * 60 + index * 7, "app_manual")
    );
    // 5 informados sobre 85: abaixo da proporção, e nenhum horário se repete.
    expect(informedTimeSignals(varied, counts)).toEqual([]);
    // Sem marcações, 3 informados ainda não bastam para a proporção.
    expect(informedTimeSignals(varied.slice(0, 3), new Map())).toEqual([]);
  });
});
