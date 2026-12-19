import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { setup, withUser, runInPonto } from "./helpers";

const DAY = "2026-03-10";
const TODAY = "2026-04-02";
const CPF = "52998224725";
const MONTH = { year: 2026, month: 3, today: TODAY };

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
  const worker = await withUser(t, {
    clerkId: "worker-1",
    name: "Edilson Bispo",
    roles: ["qr_operator"],
    permissionGrants: ["ponto.registrar"],
  });
  const other = await withUser(t, {
    clerkId: "worker-2",
    name: "Outra Pessoa",
    roles: ["qr_operator"],
    permissionGrants: ["ponto.registrar"],
  });
  const hr = await withUser(t, { clerkId: "hr-1", name: "RH", roles: ["rh"] });
  return {
    t,
    worker,
    other,
    hr,
    workerId: await userIdOf(t, "worker-1"),
    otherId: await userIdOf(t, "worker-2"),
  };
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

describe("ponto: espelho de ponto", () => {
  test("a pessoa vê só o próprio espelho e o RH vê o de qualquer pessoa", async () => {
    const { worker, other, hr, workerId, otherId } = await seed();
    await punch(worker, DAY, "07:00");
    await punch(other, DAY, "08:00");
    setClock(TODAY, "09:00");

    const own = await worker.query(api.timeClockSheet.mySheet, MONTH);
    expect(own.worker.userId).toBe(workerId);
    expect(own.sheet.days.find((day) => day.date === DAY)!.original).toHaveLength(1);

    await expect(
      worker.query(api.timeClockSheet.getSheet, { userId: otherId, ...MONTH })
    ).rejects.toThrow();

    const viaHr = await hr.query(api.timeClockSheet.getSheet, { userId: otherId, ...MONTH });
    expect(viaHr.worker.name).toBe("Outra Pessoa");
    expect(viaHr.sheet.days.find((day) => day.date === DAY)!.marks[0]!.minute).toBe(8 * 60);
  });

  test("as marcações tratadas são as mesmas do AEJ, com NSR, motivo e jornada", async () => {
    const { t, worker, hr, workerId } = await seed();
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
    setClock(TODAY, "09:00");

    const view = await hr.query(api.timeClockSheet.getSheet, { userId: workerId, ...MONTH });
    const aej = await hr.query(api.timeClockFiles.getAejData, { from: "2026-03-01", to: "2026-03-31" });
    const day = view.sheet.days.find((item) => item.date === DAY)!;
    expect(day.marks.map(({ at, kind, seq, reason }) => ({ at, kind, seq, reason }))).toEqual(
      aej.people[0]!.marks.map(({ at, kind, seq, reason }) => ({ at, kind, seq, reason }))
    );
    const nsrs = await runInPonto(t, async (ctx) =>
      (await ctx.db.query("clockPunches").collect()).map((item) => item.nsr).sort((a, b) => a - b)
    );
    expect(day.original.map((item) => item.nsr)).toEqual(nsrs);
    expect(day.marks.find((mark) => mark.origin === "included")!.reason).toBe("Esqueceu de marcar a saída");
    expect(day.workedMinutes).toBe(298 + 240);
    expect(day.status).toBe("worked");
    expect(view.sheet.totals.workedMinutes).toBe(298 + 240);
    expect(view.worker.cpf).toBe(CPF);
  });

  test("dia sem saída fica pendente e o horário informado pendente aparece no dia", async () => {
    const { worker, hr, workerId } = await seed();
    await punch(worker, DAY, "07:00");
    await punch(worker, "2026-03-11", "07:00");
    setClock("2026-03-12", "08:00");
    await worker.mutation(api.timeClockPunch.requestMissed, {
      date: "2026-03-11",
      role: "saida",
      minute: 17 * 60,
      reason: "Esqueci de marcar",
    });
    setClock(TODAY, "09:00");

    const view = await hr.query(api.timeClockSheet.getSheet, { userId: workerId, ...MONTH });
    const first = view.sheet.days.find((item) => item.date === DAY)!;
    expect(first.status).toBe("pending");
    expect(first.workedMinutes).toBe(0);
    const second = view.sheet.days.find((item) => item.date === "2026-03-11")!;
    expect(second.flags).toContain("1 horário informado aguardando o RH");
    // O pendente ainda não é marcação: não entra nas tratadas (como no AEJ).
    expect(second.marks.every((mark) => mark.origin === "original")).toBe(true);
    expect(view.sheet.totals.pendingDays).toBe(2);
  });

  test("admissão e cargo: os do ponto valem sobre os da folha com o mesmo CPF", async () => {
    const { t, worker, hr, workerId } = await seed();
    setClock(TODAY, "09:00");
    let view = await worker.query(api.timeClockSheet.mySheet, MONTH);
    expect(view.missing).toEqual(
      expect.arrayContaining([expect.stringContaining("CPF"), "Data de admissão da pessoa.", "Cargo ou função da pessoa."])
    );

    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId: workerId, cpf: CPF });
    await t.run(async (ctx) => {
      await ctx.db.insert("employees", {
        name: "Edilson Bispo",
        nameNormalized: "edilson bispo",
        cpf: "529.982.247-25",
        cpfNormalized: CPF,
        jobTitle: "Ajudante",
        hiredAt: Date.parse("2025-02-03T00:00:00-03:00"),
        status: "active",
        paymentMethod: "pix",
        baseSalaryCents: 0,
        receivesFoodBasket: false,
        dailyTransitCents: 0,
        defaultTransportFoodDays: 0,
        createdAt: Date.now(),
      });
    });
    view = await worker.query(api.timeClockSheet.mySheet, MONTH);
    expect(view.worker).toMatchObject({
      admissionDate: "2025-02-03",
      jobTitle: "Ajudante",
      admissionFromPayroll: true,
      jobTitleFromPayroll: true,
    });

    await expect(
      worker.mutation(api.timeClockSheet.setPersonDetails, {
        userId: workerId,
        admissionDate: "2025-01-01",
        jobTitle: "Encarregado",
      })
    ).rejects.toThrow();
    await expect(
      hr.mutation(api.timeClockSheet.setPersonDetails, { userId: workerId, admissionDate: "03/02/2025", jobTitle: null })
    ).rejects.toThrow("Data de admissão inválida");
    await hr.mutation(api.timeClockSheet.setPersonDetails, {
      userId: workerId,
      admissionDate: null,
      jobTitle: "  Técnico   de refrigeração ",
    });
    view = await worker.query(api.timeClockSheet.mySheet, MONTH);
    expect(view.worker).toMatchObject({
      admissionDate: "2025-02-03",
      jobTitle: "Técnico de refrigeração",
      admissionFromPayroll: true,
      jobTitleFromPayroll: false,
    });
  });

  test("PDF: a pessoa baixa o próprio e só o RH baixa o de outra pessoa", async () => {
    const { worker, hr, otherId } = await seed();
    await punch(worker, DAY, "07:00");
    await punch(worker, DAY, "17:00");
    setClock(TODAY, "09:00");

    const own = await worker.action(api.timeClockSheet.sheetPdf, { year: 2026, month: 3 });
    expect(own.fileName).toBe("espelho-ponto-2026-03-edilson-bispo.pdf");
    expect(new TextDecoder().decode(new Uint8Array(own.bytes).slice(0, 5))).toBe("%PDF-");

    await expect(
      worker.action(api.timeClockSheet.sheetPdf, { userId: otherId, year: 2026, month: 3 })
    ).rejects.toThrow();
    const viaHr = await hr.action(api.timeClockSheet.sheetPdf, { userId: otherId, year: 2026, month: 3 });
    expect(viaHr.fileName).toBe("espelho-ponto-2026-03-outra-pessoa.pdf");
  });
});
