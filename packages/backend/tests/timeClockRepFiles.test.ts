import { afdPunchHashInput } from "@rlpapp/shared/rh/repFiles";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { sha256Hex } from "../convex/model/hr/timeClockPunch";
import { setup, withUser } from "./helpers";

const DAY = "2026-03-10";
const CPF = "52998224725";
const OTHER_CPF = "11144477735";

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
  test("registros do período com a cadeia de hash desde o NSR 1", async () => {
    const { hr, worker, workerId } = await seed();
    await punch(worker, "2026-03-09", "07:00"); // antes do período: só entra no hash
    await punch(worker, DAY, "07:02");
    await punch(worker, DAY, "12:00");

    const missing = await hr.query(api.timeClockFiles.getAfdPage, {
      from: DAY,
      to: DAY,
      afterNsr: 0,
      previousHash: "",
    });
    expect(missing.missingCpf).toEqual([{ userId: workerId, personName: "Edilson Bispo" }]);

    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: CPF });
    const page = await hr.query(api.timeClockFiles.getAfdPage, {
      from: DAY,
      to: DAY,
      afterNsr: 0,
      previousHash: "",
    });
    expect(page).toMatchObject({ lastNsr: 3, done: true, missingCpf: [] });
    expect(page.records).toHaveLength(2);
    const [first, second] = page.records as [string, string];
    expect(first).toHaveLength(137);
    expect(first.slice(0, 10)).toBe("0000000027");
    expect(first.slice(10, 34)).toBe("2026-03-10T07:02:00-0300");
    expect(first.slice(34, 46)).toBe(`0${CPF}`);
    expect(first.slice(70, 73)).toBe("010");

    // O hash de cada registro cobre os campos 1 a 7 e o hash do anterior,
    // inclusive o da marcação de antes do período.
    const before = await hr.query(api.timeClockFiles.getAfdPage, {
      from: "2026-03-09",
      to: "2026-03-09",
      afterNsr: 0,
      previousHash: "",
    });
    const previous = before.records[0]!;
    expect(previous.slice(73)).toBe(sha256Hex(afdPunchHashInput(previous.slice(0, 73), "")));
    expect(first.slice(73)).toBe(sha256Hex(afdPunchHashInput(first.slice(0, 73), previous.slice(73))));
    expect(second.slice(73)).toBe(sha256Hex(afdPunchHashInput(second.slice(0, 73), first.slice(73))));
    expect(page.lastHash).toBe(second.slice(73));

    // Em lotes, o resultado é o mesmo.
    const records: string[] = [];
    let afterNsr = 0;
    let previousHash = "";
    for (;;) {
      const batch = await hr.query(api.timeClockFiles.getAfdPage, {
        from: DAY,
        to: DAY,
        afterNsr,
        previousHash,
        limit: 1,
      });
      records.push(...batch.records);
      afterNsr = batch.lastNsr;
      previousHash = batch.lastHash;
      if (batch.done) break;
    }
    expect(records).toEqual(page.records);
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

const afdDay = { from: DAY, to: DAY, afterNsr: 0, previousHash: "" };

describe("ponto: CPF histórico nos arquivos fiscais", () => {
  test("a troca e a remoção preservam o AFD e o AEJ, inclusive após cadastro tardio", async () => {
    const { hr, worker, workerId } = await seed();
    const save = (cpf: string | null) =>
      hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf });
    const exportDay = () => hr.query(api.timeClockFiles.getAfdPage, afdDay);
    await punch(worker, DAY, "07:00");
    await save(CPF);
    const original = await exportDay();
    expect(original.records[0]!.slice(34, 46)).toBe("0" + CPF);
    await save(OTHER_CPF);
    await punch(worker, "2026-03-11", "07:00");
    await save(null);
    expect((await exportDay()).records).toEqual(original.records);
    const range = { from: DAY, to: "2026-03-11" };
    const both = await hr.query(api.timeClockFiles.getAfdPage, { ...afdDay, ...range });
    expect(both.records.map((row) => row.slice(34, 46))).toEqual(["0" + CPF, "0" + OTHER_CPF]);
    const aej = await hr.query(api.timeClockFiles.getAejData, range);
    expect(aej.people.map((person) => [person.cpf, person.marks.length])).toEqual([
      [CPF, 1], [OTHER_CPF, 1],
    ]);
    expect(aej.missingCpf).toEqual([]);
    expect((await hr.query(api.timeClock.listClockPeople, {})).find((p) => p.userId === workerId)?.cpf).toBeNull();

    await punch(worker, "2026-03-12", "07:00");
    const next = { ...afdDay, from: "2026-03-12", to: "2026-03-12" };
    expect((await hr.query(api.timeClockFiles.getAfdPage, next)).missingCpf).toHaveLength(1);
    await save(CPF);
    expect((await hr.query(api.timeClockFiles.getAfdPage, next)).missingCpf).toEqual([]);
    expect((await exportDay()).records).toEqual(original.records);
  });

  test("o CPF ainda pendente de uma pessoa inativa bloqueia o lote seguinte até o cadastro pelo RH", async () => {
    const { t, worker, workerId, hr } = await seed();
    await punch(worker, "2026-02-28", "07:00");
    await t.run((ctx) => ctx.db.patch("users", workerId, { isActive: false }));
    const other = await withUser(t, {
      clerkId: "worker-2", roles: ["qr_operator"], permissionGrants: ["ponto.registrar"],
    });
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: await userIdOf(t, "worker-2"), cpf: OTHER_CPF });
    await punch(other, DAY, "07:00");
    const first = await hr.query(api.timeClockFiles.getAfdPage, { ...afdDay, limit: 1 });
    const pending = { userId: workerId, personName: "Edilson Bispo" };
    expect(first).toMatchObject({ missingCpf: [pending], records: [], done: true, lastHash: "" });
    const aejRange = { from: "2026-02-28", to: DAY };
    expect((await hr.query(api.timeClockFiles.getAejData, aejRange)).missingCpf).toEqual([pending]);
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: pending.userId, cpf: CPF, expectedCpf: null });
    expect((await hr.query(api.timeClockFiles.getAejData, aejRange)).missingCpf).toEqual([]);
    const march = await hr.query(api.timeClockFiles.getAfdPage, afdDay);
    expect(march.missingCpf).toEqual([]);
    expect(march.records).toHaveLength(1);
    await expect(hr.mutation(api.timeClockFiles.setPersonCpf, {
      userId: workerId, cpf: null, expectedCpf: null,
    })).rejects.toThrow("O CPF mudou");
    // Remover o CPF de fevereiro não muda o hash de outra pessoa em março.
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: null, expectedCpf: CPF });
    expect(await hr.query(api.timeClockFiles.getAfdPage, afdDay)).toEqual(march);
  });

  test("um CPF posterior só bloqueia se houver outro NSR do período, inclusive offline", async () => {
    const { t, worker, workerId, hr } = await seed();
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: CPF });
    await punch(worker, DAY, "07:00");
    const original = await hr.query(api.timeClockFiles.getAfdPage, afdDay);
    const other = await withUser(t, {
      clerkId: "worker-2", roles: ["qr_operator"], permissionGrants: ["ponto.registrar"],
    });
    await punch(other, "2026-04-01", "07:00");
    expect(await hr.query(api.timeClockFiles.getAfdPage, { ...afdDay, limit: 2 })).toEqual(original);
    await worker.mutation(api.timeClockPunch.register, {
      clientPunchId: "offline", capturedAt: Date.parse("2026-03-09T17:00:00-03:00"), offline: true,
    });
    // A marcação que depende do CPF faltante está em um dia anterior ao último dia do período.
    const blocked = await hr.query(api.timeClockFiles.getAfdPage, {
      ...afdDay, from: "2026-03-01", limit: 2,
    });
    expect(blocked.missingCpf.map((p) => p.userId)).toEqual([await userIdOf(t, "worker-2")]);
    expect(blocked.lastHash).toBe(original.lastHash);
    expect(blocked.done).toBe(true);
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
