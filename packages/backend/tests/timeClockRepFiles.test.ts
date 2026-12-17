import { afdPunchFields, afdPunchHash } from "@rlpapp/shared/rh/afd";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { setup, withUser } from "./helpers";

const DAY = "2026-03-10";
const CPF = "52998224725";
const OTHER_CPF = "11144477735";
const afdDay = { from: DAY, to: DAY, afterNsr: 0 };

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
  const workerId = await userIdOf(t, "worker-1");
  return { t, worker, hr, workerId };
}

async function userIdOf(t: ReturnType<typeof setup>, clerkId: string) {
  return await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", clerkId))
      .unique();
    return user!._id;
  });
}

type Seeded = Awaited<ReturnType<typeof seed>>;

async function punch(worker: Seeded["worker"], date: string, label: string) {
  setClock(date, label);
  return await worker.mutation(api.timeClockPunch.register, {
    clientPunchId: `${date}-${label}`,
    capturedAt: Date.now(),
    ...POS,
  });
}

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

describe("ponto: identificação dos arquivos fiscais", () => {
  test("grava só com CNPJ válido e guarda só os dígitos", async () => {
    const { hr, worker } = await seed();
    await expect(
      hr.mutation(api.timeClockFiles.saveRepIdentity, { ...IDENTITY, employerDocument: "11222333000100" })
    ).rejects.toThrow("CNPJ (ou CPF) do empregador inválido");

    await hr.mutation(api.timeClockFiles.saveRepIdentity, IDENTITY);
    expect(await hr.query(api.timeClockFiles.getRepIdentity, {})).toEqual({
      ...IDENTITY,
      employerDocument: "11222333000181",
      inpiNumber: "5120260012345",
    });

    await expect(worker.query(api.timeClockFiles.getRepIdentity, {})).rejects.toThrow();
  });
});

describe("ponto: CPF de quem bate ponto", () => {
  test("valida, não repete entre usuários e aparece na lista", async () => {
    const { t, hr, workerId } = await seed();
    await expect(
      hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: "123.456.789-00" })
    ).rejects.toThrow("CPF inválido");

    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: "529.982.247-25" });
    const people = await hr.query(api.timeClock.listClockPeople, {});
    expect(people.find((person) => person.userId === workerId)?.cpf).toBe(CPF);

    await withUser(t, { clerkId: "worker-2", name: "Outro", roles: ["qr_operator"] });
    const otherId = await userIdOf(t, "worker-2");
    await expect(
      hr.mutation(api.timeClockFiles.setPersonCpf, { userId: otherId, cpf: CPF })
    ).rejects.toThrow("Este CPF já está com Edilson Bispo");

    // Quem bate ponto não fica sem CPF; sem o ponto liberado, o CPF sai.
    await expect(
      hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: null })
    ).rejects.toThrow("bate ponto e precisa de CPF");
    await hr.mutation(api.timeClock.setClocksIn, { userId: workerId, enabled: false });
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: null });
    expect(
      (await hr.query(api.timeClock.listClockPeople, {})).find((person) => person.userId === workerId)?.cpf
    ).toBeNull();
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: otherId, cpf: OTHER_CPF });
  });

  test("texto sem CPF é recusado (só null remove) e a auditoria guarda o CPF mascarado", async () => {
    const { t, hr, workerId } = await seed();
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: CPF });
    await expect(
      hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: "abc" })
    ).rejects.toThrow("CPF inválido");
    const people = await hr.query(api.timeClock.listClockPeople, {});
    expect(people.find((person) => person.userId === workerId)?.cpf).toBe(CPF);

    const logs = await t.run((ctx) => ctx.db.query("auditLogs").collect());
    const snapshots = logs
      .filter((log) => log.tableName === "clockPersonCpfs")
      .map((log) => JSON.stringify([log.snapshotBefore, log.snapshotAfter]));
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toContain("***.***.*47-25");
    expect(snapshots[0]).not.toContain(CPF);
  });
});

describe("ponto: AFD", () => {
  test("registros do período em ordem de NSR, com o hash gravado em cada marcação", async () => {
    const { hr, worker, workerId } = await seed();
    await hr.mutation(api.timeClockFiles.saveRepIdentity, IDENTITY); // NSR 1: registro "2"
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: CPF }); // NSR 2: "5" (I)
    const before = await punch(worker, "2026-03-09", "07:00"); // NSR 3, fora do período
    const first = await punch(worker, DAY, "07:02"); // NSR 4
    const second = await punch(worker, DAY, "12:00"); // NSR 5

    // Os eventos foram gravados no dia 10 (relógio às 07:00): entram no período.
    const page = await hr.query(api.timeClockFiles.getAfdPage, afdDay);
    expect(page).toMatchObject({ lastNsr: 5, done: true, withoutCpf: [] });
    expect(page.records.map((record) => [record.slice(0, 9), record.charAt(9), record.length])).toEqual([
      ["000000001", "2", 331],
      ["000000002", "5", 118],
      ["000000004", "7", 137],
      ["000000005", "7", 137],
    ]);
    const [, employee, r4, r5] = page.records as [string, string, string, string];
    expect(employee.slice(34, 47)).toBe("I0" + CPF);
    expect(r4.slice(10, 34)).toBe("2026-03-10T07:02:00-0300");
    expect(r4.slice(34, 46)).toBe(`0${CPF}`);
    expect(r4.slice(70, 73)).toBe("010");

    // O hash do arquivo é o do comprovante, encadeado ao do registro "7" anterior
    // (inclusive o de antes do período), e foi gravado na marcação.
    expect(r4.slice(73)).toBe(first.hash);
    expect(r5.slice(73)).toBe(second.hash);
    expect(first.hash).toBe(afdPunchHash(r4.slice(0, 73), before.hash!));
    expect(second.hash).toBe(afdPunchHash(r5.slice(0, 73), first.hash!));
    expect(before.hash).toBe(afdPunchHash(afdPunchFields({
      nsr: 3,
      punchedAt: Date.parse("2026-03-09T07:00:00-03:00"),
      cpf: CPF,
      recordedAt: Date.parse("2026-03-09T07:00:00-03:00"),
      offline: false,
    }), ""));

    // Em lotes, o resultado é o mesmo.
    const records: string[] = [];
    let afterNsr = 0;
    for (;;) {
      const batch = await hr.query(api.timeClockFiles.getAfdPage, { ...afdDay, afterNsr, limit: 1 });
      records.push(...batch.records);
      afterNsr = batch.lastNsr;
      if (batch.done) break;
    }
    expect(records).toEqual(page.records);
  });

  test("marcação sem CPF é gravada com zeros, avisa e não muda depois do cadastro", async () => {
    const { hr, worker, workerId } = await seed();
    const receipt = await punch(worker, DAY, "07:00");
    expect(receipt.comprovante.employeeCpf).toBeNull();
    expect(receipt.hash).toMatch(/^[0-9a-f]{64}$/);

    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: CPF });
    const page = await hr.query(api.timeClockFiles.getAfdPage, afdDay);
    const punches = page.records.filter((record) => record.charAt(9) === "7");
    expect(punches).toHaveLength(1);
    expect(punches[0]!.slice(34, 46)).toBe("0".repeat(12));
    expect(punches[0]!.slice(73)).toBe(receipt.hash);
    expect(page.withoutCpf).toEqual([{ userId: workerId, personName: "Edilson Bispo" }]);
    // O AEJ (tratamento) usa o CPF informado depois.
    const aej = await hr.query(api.timeClockFiles.getAejData, { from: DAY, to: DAY });
    expect(aej.people.map((person) => person.cpf)).toEqual([CPF]);
  });

  test("período sem nada gravado sai vazio", async () => {
    const { hr, worker, workerId } = await seed();
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: CPF });
    await punch(worker, DAY, "07:00");
    const empty = await hr.query(api.timeClockFiles.getAfdPage, { ...afdDay, from: "2026-02-01", to: "2026-02-28" });
    expect(empty).toMatchObject({ records: [], done: true });
  });
});

describe("ponto: AEJ", () => {
  test("entradas e saídas em pares, repetida desconsiderada e horário incluído pelo RH", async () => {
    const { hr, worker, workerId } = await seed();
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: CPF });
    await punch(worker, DAY, "07:02");
    await punch(worker, DAY, "07:03");
    await punch(worker, DAY, "12:00");
    await punch(worker, DAY, "13:00");
    setClock("2026-03-11", "09:00");
    await hr.mutation(api.timeClock.includeMissed, {
      userId: workerId,
      date: DAY,
      role: "saida",
      minute: 17 * 60,
      reason: "Esqueceu de marcar a saída",
    });

    const data = await hr.query(api.timeClockFiles.getAejData, { from: DAY, to: DAY });
    expect(data.missingCpf).toEqual([]);
    expect(data.schedules).toEqual([{ code: "J1", schedule: expect.any(Object) }]);
    expect(data.people).toHaveLength(1);
    const marks = data.people[0]!.marks.map(({ kind, seq, informed, scheduleCode, reason }) => ({
      kind,
      seq,
      informed,
      scheduleCode,
      reason,
    }));
    expect(marks).toEqual([
      { kind: "E", seq: 1, informed: false, scheduleCode: "J1", reason: null },
      { kind: "D", seq: 1, informed: false, scheduleCode: null, reason: "Marcação repetida" },
      { kind: "S", seq: 1, informed: false, scheduleCode: null, reason: null },
      { kind: "E", seq: 2, informed: false, scheduleCode: null, reason: null },
      { kind: "S", seq: 2, informed: true, scheduleCode: null, reason: "Esqueceu de marcar a saída" },
    ]);
    expect(data.people[0]!.marks[4]!.at).toBe(Date.parse(`${DAY}T17:00:00-03:00`));
  });

  test("período longo demais é recusado", async () => {
    const { hr } = await seed();
    await expect(
      hr.query(api.timeClockFiles.getAejData, { from: "2026-01-01", to: "2026-04-30" })
    ).rejects.toThrow("Gere o AEJ em períodos de até 62 dias");
  });
});

describe("ponto: CPF histórico nos arquivos fiscais", () => {
  test("cada marcação guarda o CPF da época; quem bate ponto não fica sem CPF", async () => {
    const { hr, worker, workerId } = await seed();
    const save = (cpf: string | null) =>
      hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf });
    await save(CPF);
    await punch(worker, DAY, "07:00");
    const original = await hr.query(api.timeClockFiles.getAfdPage, afdDay);
    await save(OTHER_CPF);
    await punch(worker, "2026-03-11", "07:00");
    // Quem bate ponto não fica sem CPF: só troca.
    await expect(save(null)).rejects.toThrow("Edilson Bispo bate ponto e precisa de CPF");

    // O dia 10 continua igual: o registro "7" é o gravado.
    const day = await hr.query(api.timeClockFiles.getAfdPage, afdDay);
    expect(day.records.filter((r) => r.charAt(9) === "7")).toEqual(
      original.records.filter((r) => r.charAt(9) === "7")
    );
    const range = { from: DAY, to: "2026-03-11" };
    const both = await hr.query(api.timeClockFiles.getAfdPage, { ...afdDay, ...range });
    expect(both.records.filter((r) => r.charAt(9) === "7").map((row) => row.slice(34, 46))).toEqual([
      "0" + CPF,
      "0" + OTHER_CPF,
    ]);
    const aej = await hr.query(api.timeClockFiles.getAejData, range);
    expect(aej.people.map((person) => [person.cpf, person.marks.length])).toEqual([
      [CPF, 1], [OTHER_CPF, 1],
    ]);
    expect(aej.missingCpf).toEqual([]);
  });

  test("o AEJ lê o dia inteiro antes de separar por CPF: a repetida continua repetida", async () => {
    const { hr, worker, workerId } = await seed();
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: CPF });
    await punch(worker, DAY, "07:00");
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: OTHER_CPF });
    await punch(worker, DAY, "07:01");
    const aej = await hr.query(api.timeClockFiles.getAejData, { from: DAY, to: DAY });
    expect(aej.people.map((person) => [person.cpf, person.marks.map((mark) => mark.kind)])).toEqual([
      [CPF, ["E"]],
      [OTHER_CPF, ["D"]],
    ]);
  });

  test("convite com horário incluído pelo RH não é apagado nem revogado no Clerk", async () => {
    const { t, hr } = await seed();
    const invitedId = await t.mutation(internal.users.upsertInvited, {
      email: "convidado@example.com", roles: ["qr_operator"], clerkInvitationId: "inv_1",
    });
    await hr.mutation(api.timeClock.includeMissed, {
      userId: invitedId, date: DAY, role: "entrada", minute: 420, reason: "Esquecimento",
    });
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const director = await withUser(t, { clerkId: "dir-1", role: "director" });
      await expect(director.action(api.userAdmin.adminRevokeInvite, { id: invitedId })).rejects.toThrow(
        "Esta pessoa já tem horários no ponto"
      );
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
    await expect(t.mutation(internal.users.deleteInvited, { id: invitedId })).rejects.toThrow(
      "Esta pessoa já tem horários no ponto"
    );
    expect(await t.run((ctx) => ctx.db.get("users", invitedId))).not.toBeNull();
  });

  test("horário informado de um convite apagado antes da trava ainda recebe CPF e sai no AEJ", async () => {
    const { t, hr } = await seed();
    const invitedId = await t.mutation(internal.users.upsertInvited, {
      email: "antigo@example.com", roles: ["qr_operator"], clerkInvitationId: "inv_2",
    });
    await hr.mutation(api.timeClock.includeMissed, {
      userId: invitedId, date: DAY, role: "entrada", minute: 420, reason: "Esquecimento",
    });
    // Como acontecia antes da trava: o cadastro sumiu e o horário ficou.
    await t.run((ctx) => ctx.db.delete("users", invitedId));
    const range = { from: DAY, to: DAY };
    expect((await hr.query(api.timeClockFiles.getAejData, range)).missingCpf.map((p) => p.userId)).toEqual([
      invitedId,
    ]);
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: invitedId, cpf: CPF });
    const aej = await hr.query(api.timeClockFiles.getAejData, range);
    expect(aej.missingCpf).toEqual([]);
    expect(aej.people.map((p) => p.cpf)).toEqual([CPF]);

    const workerId = await userIdOf(t, "worker-1");
    await t.run((ctx) => ctx.db.delete("users", workerId));
    await expect(
      hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: OTHER_CPF })
    ).rejects.toThrow("Usuário não encontrado");
  });

  test("o AEJ preserva o CPF de um horário informado mesmo sem marcação no app", async () => {
    const { hr, workerId } = await seed();
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: CPF });
    await hr.mutation(api.timeClock.includeMissed, {
      userId: workerId, date: DAY, role: "entrada", minute: 420, reason: "Esquecimento",
    });
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: OTHER_CPF });
    const aej = await hr.query(api.timeClockFiles.getAejData, { from: DAY, to: DAY });
    expect(aej.people[0]?.cpf).toBe(CPF);
  });
});
