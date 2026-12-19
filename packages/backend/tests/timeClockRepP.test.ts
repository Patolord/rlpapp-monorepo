import { afdPunchFields, afdPunchHash } from "@upcraft/ponto/afd";
import { PUNCH_RECEIPT_TITLE, punchReceiptText } from "@upcraft/ponto/punchReceipt";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { mirrorClockPerson, runInPonto, setup, withUser } from "./helpers";

const DAY = "2026-03-10";
const CPF = "52998224725";
const OTHER_CPF = "11144477735";
const POS = { latitude: -23.5290093, longitude: -46.6738077 };

function setClock(date: string, label: string) {
  vi.setSystemTime(Date.parse(`${date}T${label}:00-03:00`));
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  setClock(DAY, "07:00");
});
afterEach(() => {
  vi.useRealTimers();
});

const IDENTITY = {
  employerDocument: "11.222.333/0001-81",
  employerName: "RLP Engenharia Ltda",
  cnoOrCaepf: null,
  serviceLocation: "Rua das Obras, 100 - São Paulo/SP",
  inpiNumber: "BR512026001234-5",
  developerDocument: null,
  developerName: null,
  developerEmail: "ti@example.com",
};

async function userIdOf(t: ReturnType<typeof setup>, clerkId: string) {
  return await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", clerkId))
      .unique();
    return user!._id;
  });
}

/** Ninguém bate ponto ainda: o RH informa o CPF e libera. */
async function seed() {
  const t = setup();
  const worker = await withUser(t, { clerkId: "worker-1", name: "Edilson Bispo", roles: ["qr_operator"] });
  const hr = await withUser(t, { clerkId: "hr-1", name: "RH", roles: ["rh"] });
  const admin = await withUser(t, { clerkId: "adm-1", name: "Admin", roles: ["admin"] });
  const workerId = await userIdOf(t, "worker-1");
  await t.run(async (ctx) => {
    await ctx.db.insert("projects", {
      name: "Obra A",
      floors: [],
      createdAt: Date.now(),
      geofence: { ...POS, radiusMeters: 300 },
    });
  });
  return { t, worker, hr, admin, workerId };
}
type Seeded = Awaited<ReturnType<typeof seed>>;

async function enable({ hr, workerId }: Seeded) {
  await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: CPF });
  await hr.mutation(api.timeClock.setClocksIn, { userId: workerId, enabled: true });
}

async function punch(worker: Seeded["worker"], date: string, label: string) {
  setClock(date, label);
  return await worker.mutation(api.timeClockPunch.register, {
    clientPunchId: `${date}-${label}`,
    capturedAt: Date.now(),
    ...POS,
  });
}

async function repEvents(t: Seeded["t"]) {
  return await runInPonto(t, async (ctx) => ctx.db.query("clockRepEvents").withIndex("by_nsr").collect());
}

describe("REP-P: CPF para bater ponto", () => {
  test("liberar o ponto em Configurações → Usuários também exige o CPF", async () => {
    const seeded = await seed();
    const { admin, hr, workerId, t } = seeded;
    await expect(
      admin.mutation(api.users.update, { id: workerId, permissionGrants: ["ponto.registrar"] })
    ).rejects.toThrow("Informe o CPF de Edilson Bispo antes de liberar o ponto");
    const user = await t.run((ctx) => ctx.db.get("users", workerId));
    expect(user?.permissionGrants ?? []).toEqual([]);

    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: CPF });
    await admin.mutation(api.users.update, { id: workerId, permissionGrants: ["ponto.registrar"] });
    expect((await repEvents(t)).map((e) => [e.nsr, e.recordType])).toEqual([[1, "5"]]);
  });

  test("quem já batia ponto sem CPF continua marcando, com aviso", async () => {
    const { t, worker, workerId, hr } = await seed();
    // Liberado antes do REP-P, sem CPF.
    const granted = await t.run(async (ctx) => {
      await ctx.db.patch("users", workerId, { permissionGrants: ["ponto.registrar"] });
      return (await ctx.db.get("users", workerId))!;
    });
    await mirrorClockPerson(t, granted);
    const receipt = await punch(worker, DAY, "07:02");
    expect(receipt.nsr).toBe(1);
    expect(receipt.comprovante.employeeCpf).toBeNull();
    const people = await hr.query(api.timeClock.listClockPeople, {});
    expect(people.find((p) => p.userId === workerId)).toMatchObject({ clocksIn: true, cpf: null });
  });
});

describe("REP-P: ARP e NSR", () => {
  test("uma sequência de NSR para marcações e eventos, desde 1", async () => {
    const seeded = await seed();
    const { t, hr, admin, worker, workerId } = seeded;
    await hr.mutation(api.timeClockFiles.saveRepIdentity, IDENTITY); // 1: "2"
    await enable(seeded); // 2: "5" I
    const first = await punch(worker, DAY, "07:02"); // 3
    // Salvar a mesma identificação não grava outro registro "2".
    await hr.mutation(api.timeClockFiles.saveRepIdentity, IDENTITY);
    await hr.mutation(api.timeClockFiles.saveRepIdentity, { ...IDENTITY, employerName: "RLP Engenharia S.A." }); // 4: "2"
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: OTHER_CPF }); // 5: E, 6: I
    await admin.mutation(api.users.update, { id: workerId, name: "Edilson B. Santos" }); // 7: A
    await hr.mutation(api.timeClockFiles.recordSensitiveEvent, { eventCode: "08", note: "Fora do ar" }); // 8
    await hr.mutation(api.timeClockFiles.recordSensitiveEvent, { eventCode: "07" }); // 9
    const second = await punch(worker, DAY, "12:00"); // 10
    await hr.mutation(api.timeClock.setClocksIn, { userId: workerId, enabled: false }); // 11: E

    expect([first.nsr, second.nsr]).toEqual([3, 10]);
    const events = await repEvents(t);
    expect(
      events.map((e) => [e.nsr, e.recordType, e.recordType === "5" ? `${e.operation} ${e.cpf} ${e.name}` : null])
    ).toEqual([
      [1, "2", null],
      [2, "5", `I ${CPF} Edilson Bispo`],
      [4, "2", null],
      [5, "5", `E ${CPF} Edilson Bispo`],
      [6, "5", `I ${OTHER_CPF} Edilson Bispo`],
      [7, "5", `A ${OTHER_CPF} Edilson B. Santos`],
      [8, "6", null],
      [9, "6", null],
      [11, "5", `E ${OTHER_CPF} Edilson B. Santos`],
    ]);
    const hrId = await userIdOf(t, "hr-1");
    expect(events[0]).toMatchObject({ actorUserId: hrId, employerDocument: "11222333000181" });

    // O hash da segunda marcação encadeia com a primeira, saltando os eventos.
    const stored = await runInPonto(t, (ctx) => ctx.db.get("clockPunches", second.punchId));
    expect(stored?.cpf).toBe(OTHER_CPF);
    expect(second.hash).toBe(
      afdPunchHash(
        afdPunchFields({ nsr: 10, punchedAt: stored!.punchedAt, cpf: OTHER_CPF, recordedAt: stored!.recordedAt!, offline: false }),
        first.hash!
      )
    );

    // O AFD do dia traz tudo, e o trailer conta cada tipo.
    const page = await hr.query(api.timeClockFiles.getAfdPage, { from: DAY, to: DAY, afterNsr: 0 });
    expect(page.records.map((r) => Number(r.slice(0, 9)))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(page.records.map((r) => r.charAt(9)).join("")).toBe("25725556675");

    // A conferência da cadeia vê os NSR dos eventos como usados (sem buraco).
    const check = await hr.query(api.timeClock.verifyPunchChain, { fromNsr: 1 });
    expect(check).toMatchObject({ checked: 2, events: 9, afdPending: 0, issues: [] });

    const listed = await hr.query(api.timeClockFiles.listRepEvents, {});
    expect(listed[0]).toMatchObject({ nsr: 11, recordType: "5", subject: "Edilson B. Santos", actorName: "RH" });
    expect(listed.find((e) => e.nsr === 8)).toMatchObject({ recordType: "6", note: "Fora do ar" });
  });

  test("o hash do AFD alterado no banco aparece na conferência", async () => {
    const seeded = await seed();
    await enable(seeded);
    const { t, worker, hr } = seeded;
    const receipt = await punch(worker, DAY, "07:02");
    await runInPonto(t, (ctx) => ctx.db.patch("clockPunches", receipt.punchId, { afdHash: "0".repeat(64) }));
    const check = await hr.query(api.timeClock.verifyPunchChain, { fromNsr: 1 });
    expect(check.issues).toEqual([expect.objectContaining({ kind: "afd_hash_mismatch", nsr: 2 })]);
  });

  test("evento sensível: só quem gerencia o ponto registra, observação curta", async () => {
    const seeded = await seed();
    await expect(
      seeded.worker.mutation(api.timeClockFiles.recordSensitiveEvent, { eventCode: "08" })
    ).rejects.toThrow();
    await expect(
      seeded.hr.mutation(api.timeClockFiles.recordSensitiveEvent, { eventCode: "08", note: "x".repeat(301) })
    ).rejects.toThrow();
  });
});

describe("REP-P: comprovante (art. 79)", () => {
  test("a marcação devolve o comprovante e ele fica disponível depois", async () => {
    const seeded = await seed();
    const { hr, worker } = seeded;
    await hr.mutation(api.timeClockFiles.saveRepIdentity, IDENTITY);
    await enable(seeded);
    const receipt = await punch(worker, DAY, "07:02");
    expect(receipt.comprovante).toEqual({
      nsr: 3,
      employerName: "RLP Engenharia Ltda",
      employerDocument: "11222333000181",
      employerCnoOrCaepf: null,
      serviceLocation: "Obra Obra A",
      employeeName: "Edilson Bispo",
      employeeCpf: CPF,
      punchedAt: Date.parse(`${DAY}T07:02:00-03:00`),
      inpiNumber: "5120260012345", // gravado só com os dígitos
      hash: receipt.hash,
    });
    const text = punchReceiptText(receipt.comprovante);
    expect(text).toContain(PUNCH_RECEIPT_TITLE);
    expect(text).toContain("000000003");

    // Depois, a identificação muda: o comprovante mostra o empregador da época.
    await hr.mutation(api.timeClockFiles.saveRepIdentity, { ...IDENTITY, employerName: "Outra Ltda" });
    const later = await worker.query(api.timeClockPunch.myReceipt, { punchId: receipt.punchId });
    expect(later).toEqual(receipt.comprovante);

    // Só a própria pessoa lê o seu.
    await expect(hr.query(api.timeClockPunch.myReceipt, { punchId: receipt.punchId })).rejects.toThrow(
      "Marcação não encontrada"
    );
  });
});

describe("REP-P: migração", () => {
  test("marcações antigas ganham CPF, hora de gravação e hash em ordem de NSR; nenhum NSR muda", async () => {
    // Todos os timers falsos: os lotes agendados rodam no runAllTimers.
    vi.useFakeTimers();
    setClock(DAY, "07:00");
    const seeded = await seed();
    const { t, hr, worker, workerId } = seeded;
    // O ponto de antes do REP-P: CPF informado, ponto liberado sem passar pela
    // ARP e marcações sem cpf/recordedAt/afdHash.
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: CPF });
    const granted = await t.run(async (ctx) => {
      await ctx.db.patch("users", workerId, { permissionGrants: ["ponto.registrar"] });
      return (await ctx.db.get("users", workerId))!;
    });
    await mirrorClockPerson(t, granted);
    const a = await punch(worker, DAY, "07:02");
    const b = await punch(worker, DAY, "12:00");
    await runInPonto(t, async (ctx) => {
      for (const id of [a.punchId, b.punchId]) {
        await ctx.db.patch("clockPunches", id, { cpf: undefined, recordedAt: undefined, afdHash: undefined });
      }
    });
    expect(await repEvents(t)).toEqual([]);
    // Feita durante a migração: a anterior ainda não tem hash.
    const c = await punch(worker, DAY, "13:00");
    expect(c.hash).toBeNull();
    await expect(hr.query(api.timeClockFiles.getAfdPage, { from: DAY, to: DAY, afterNsr: 0 })).rejects.toThrow(
      "em cálculo"
    );

    await hr.mutation(api.timeClockFiles.saveRepIdentity, IDENTITY); // 4: "2" (já com a ARP)
    const state = await t.mutation(internal.migrations.startRepRegistry, {});
    expect(state).toEqual({ employer: false, people: 1 });
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());

    const punches = await runInPonto(t, (ctx) => ctx.db.query("clockPunches").withIndex("by_nsr").collect());
    expect(punches.map((p) => [p.nsr, p.cpf])).toEqual([
      [1, CPF],
      [2, CPF],
      [3, CPF],
    ]);
    // As antigas recebem a hora da gravação no banco (`createdAt`: o `_creationTime` do app).
    expect(punches.slice(0, 2).map((p) => p.recordedAt)).toEqual(punches.slice(0, 2).map((p) => p.createdAt));
    let previous = "";
    for (const p of punches) {
      const expected = afdPunchHash(
        afdPunchFields({ nsr: p.nsr, punchedAt: p.punchedAt, cpf: p.cpf!, recordedAt: p.recordedAt!, offline: p.offline }),
        previous
      );
      expect(p.afdHash).toBe(expected);
      previous = expected;
    }
    const events = await repEvents(t);
    expect(events.map((e) => [e.nsr, e.recordType])).toEqual([
      [4, "2"],
      [5, "5"],
    ]);
    expect((await hr.query(api.timeClock.verifyPunchChain, { fromNsr: 1 })).issues).toEqual([]);
    // Rodar de novo não grava nada.
    expect(await t.mutation(internal.migrations.startRepRegistry, {})).toEqual({ employer: false, people: 0 });
  });
});
