import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { sendDueTimeClockReminders } from "../convex/model/hr/timeClockReminders";
import { setup, withUser, runInPonto } from "./helpers";

// Março de 2026: dia 8 e 15 são domingos, 9 segunda, 10 terça, 12 quinta.
const SUNDAY = "2026-03-08";
const MONDAY = "2026-03-09";
const TUESDAY = "2026-03-10";
const THURSDAY = "2026-03-12";
const NEXT_SUNDAY = "2026-03-15";

const at = (label: string) => {
  const [hours, minutes] = label.split(":").map(Number);
  return hours! * 60 + minutes!;
};
function setClock(date: string, label: string) {
  vi.setSystemTime(Date.parse(`${date}T${label}:00-03:00`));
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  setClock(TUESDAY, "07:02");
});
afterEach(() => {
  vi.useRealTimers();
});

type Day = { periods: Array<{ startMinute: number; endMinute: number }>; freeLunch: boolean } | null;
function day(e1: string, s1: string, e2?: string, s2?: string, freeLunch = false): Day {
  const periods = [{ startMinute: at(e1), endMinute: at(s1) }];
  if (e2 && s2) periods.push({ startMinute: at(e2), endMinute: at(s2) });
  return { periods, freeLunch };
}

/** Seg a qua 08:00-12:00 13:12-18:00, qui e sex até 17:00, fim de semana de folga. */
const ESCRITORIO: Day[] = [
  null,
  day("08:00", "12:00", "13:12", "18:00"),
  day("08:00", "12:00", "13:12", "18:00"),
  day("08:00", "12:00", "13:12", "18:00"),
  day("08:00", "12:00", "13:12", "17:00"),
  day("08:00", "12:00", "13:12", "17:00"),
  null,
];
/** Seg a qui 07:00-12:00 13:00-16:30, sex até 16:00, almoço livre. */
const OBRA: Day[] = [
  null,
  ...Array.from({ length: 4 }, () => day("07:00", "12:00", "13:00", "16:30", true)),
  day("07:00", "12:00", "13:00", "16:00", true),
  null,
];

async function seed() {
  const t = setup();
  const worker = await withUser(t, {
    clerkId: "worker-1",
    name: "Edilson Bispo",
    roles: ["qr_operator"],
    permissionGrants: ["ponto.registrar"],
  });
  const hr = await withUser(t, { clerkId: "hr-1", name: "RH", roles: ["rh"] });
  const viewer = await withUser(t, {
    clerkId: "viewer-1",
    name: "Só vê",
    roles: ["engenharia"],
    permissionGrants: ["rh.ponto.read"],
  });
  const userId = await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", "worker-1"))
      .unique();
    return user!._id;
  });
  return { t, worker, hr, viewer, userId };
}

describe("horários: cadastro", () => {
  test("cria, lista, valida, edita e apaga", async () => {
    const { hr, viewer } = await seed();
    const id = await hr.mutation(api.timeClockSchedules.create, {
      name: "  Horário Comercial   Escritório ",
      active: true,
      days: ESCRITORIO,
    });
    const view = await viewer.query(api.timeClockSchedules.list, {});
    expect(view.schedules).toEqual([
      expect.objectContaining({
        _id: id,
        name: "Horário Comercial Escritório",
        kind: "weekly",
        active: true,
        days: ESCRITORIO,
        isDefault: false,
        peopleCount: 0,
      }),
    ]);
    // Sem horário padrão, vale a jornada antiga (a padrão, sem nenhuma configurada).
    expect(view.defaultScheduleId).toBeNull();
    expect(view.legacyCompanySchedule).toMatchObject({ startMinute: 7 * 60, endMinute: 17 * 60 });

    await expect(
      viewer.mutation(api.timeClockSchedules.create, { name: "X", active: true, days: ESCRITORIO })
    ).rejects.toThrow();
    await expect(
      hr.mutation(api.timeClockSchedules.create, {
        name: "horario comercial escritorio",
        active: true,
        days: ESCRITORIO,
      })
    ).rejects.toThrow(/Já existe/);
    const broken = [...ESCRITORIO];
    broken[6] = day("18:00", "08:00");
    await expect(
      hr.mutation(api.timeClockSchedules.create, { name: "Quebrado", active: true, days: broken })
    ).rejects.toThrow(/Sábado: a saída precisa ser depois da entrada/);
    await expect(
      hr.mutation(api.timeClockSchedules.create, { name: "Vazio", active: true, days: Array(7).fill(null) })
    ).rejects.toThrow(/pelo menos um dia/);

    // Almoço livre só vale com intervalo: é guardado normalizado.
    const half = [...ESCRITORIO];
    half[6] = { periods: [{ startMinute: at("08:00"), endMinute: at("12:00") }], freeLunch: true };
    await hr.mutation(api.timeClockSchedules.update, {
      workScheduleId: id,
      name: "Escritório",
      active: false,
      days: half,
    });
    const [edited] = (await hr.query(api.timeClockSchedules.list, {})).schedules;
    expect(edited).toMatchObject({ name: "Escritório", active: false });
    expect(edited!.days[6]).toEqual(day("08:00", "12:00"));

    // Nunca usado: pode apagar.
    await hr.mutation(api.timeClockSchedules.remove, { workScheduleId: id });
    expect((await hr.query(api.timeClockSchedules.list, {})).schedules).toEqual([]);
  });

  test("horário usado não é apagado nem inativado enquanto alguém o segue", async () => {
    const { hr, userId } = await seed();
    const escritorio = await hr.mutation(api.timeClockSchedules.create, {
      name: "Escritório",
      active: true,
      days: ESCRITORIO,
    });
    const obra = await hr.mutation(api.timeClockSchedules.create, { name: "Obra", active: true, days: OBRA });
    await hr.mutation(api.timeClockSchedules.setDefault, { workScheduleId: escritorio });
    await hr.mutation(api.timeClockSchedules.assign, { userId, workScheduleId: obra });

    const update = (workScheduleId: typeof obra, name: string, days: Day[]) =>
      hr.mutation(api.timeClockSchedules.update, { workScheduleId, name, active: false, days });
    await expect(update(escritorio, "Escritório", ESCRITORIO)).rejects.toThrow(/padrão da empresa/);
    await expect(update(obra, "Obra", OBRA)).rejects.toThrow(/1 pessoa\(s\) seguem/);
    await expect(hr.mutation(api.timeClockSchedules.remove, { workScheduleId: obra })).rejects.toThrow(
      /Marque como inativo/
    );

    const view = await hr.query(api.timeClockSchedules.list, {});
    expect(view.defaultScheduleId).toBe(escritorio);
    expect(view.legacyCompanySchedule).toBeNull();
    expect(view.schedules.map((row) => [row.name, row.isDefault, row.peopleCount])).toEqual([
      ["Escritório", true, 0],
      ["Obra", false, 1],
    ]);

    // De volta ao padrão: a obra pode ser inativada, mas segue no histórico.
    await hr.mutation(api.timeClockSchedules.assign, { userId, workScheduleId: null });
    await update(obra, "Obra", OBRA);
    await expect(hr.mutation(api.timeClockSchedules.assign, { userId, workScheduleId: obra })).rejects.toThrow(
      /inativo/
    );
    await expect(hr.mutation(api.timeClockSchedules.setDefault, { workScheduleId: obra })).rejects.toThrow(
      /inativo/
    );
  });
});

describe("horários: leitura pelo dia da semana", () => {
  test("cada pessoa lê pelo seu horário, ou pelo padrão da empresa", async () => {
    const { hr, worker, userId } = await seed();
    const escritorio = await hr.mutation(api.timeClockSchedules.create, {
      name: "Escritório",
      active: true,
      days: ESCRITORIO,
    });
    const obra = await hr.mutation(api.timeClockSchedules.create, { name: "Obra", active: true, days: OBRA });
    await hr.mutation(api.timeClockSchedules.setDefault, { workScheduleId: escritorio });

    const tuesday = await worker.query(api.timeClockPunch.getContext, { date: TUESDAY });
    expect(tuesday).toMatchObject({
      scheduleName: "Escritório",
      dayOff: false,
      schedule: {
        startMinute: at("08:00"),
        endMinute: at("18:00"),
        lunchMinutes: 72,
        lunchWindowStartMinute: at("12:00"),
        lunchWindowEndMinute: at("13:12"),
      },
    });
    expect(tuesday.week).toHaveLength(7);
    expect(tuesday.week[0]).toBeNull();
    expect(tuesday.week[4]).toMatchObject({ endMinute: at("17:00") });

    const thursday = await worker.query(api.timeClockPunch.getContext, { date: THURSDAY });
    expect(thursday.schedule.endMinute).toBe(at("17:00"));
    // Folga: entrada e saída do primeiro dia de trabalho, sem almoço previsto.
    const sunday = await worker.query(api.timeClockPunch.getContext, { date: NEXT_SUNDAY });
    expect(sunday).toMatchObject({ dayOff: true, schedule: { startMinute: at("08:00"), lunchMinutes: 0 } });

    await hr.mutation(api.timeClockSchedules.assign, { userId, workScheduleId: obra });
    const own = await worker.query(api.timeClockPunch.getContext, { date: TUESDAY });
    expect(own).toMatchObject({
      scheduleName: "Obra",
      schedule: {
        startMinute: at("07:00"),
        endMinute: at("16:30"),
        lunchMinutes: 60,
        // Almoço livre: até 1 h antes e depois do horário da tabela.
        lunchWindowStartMinute: at("11:00"),
        lunchWindowEndMinute: at("14:00"),
      },
    });
    const people = await hr.query(api.timeClock.listClockPeople, {});
    expect(people.find((person) => person.userId === userId)).toMatchObject({
      workScheduleId: obra,
      workScheduleName: "Obra",
      legacySchedule: null,
    });
  });

  test("o dia de folga trabalhado não pede almoço e o lembrete de entrada não sai na folga", async () => {
    const { t, hr, worker, userId } = await seed();
    const escritorio = await hr.mutation(api.timeClockSchedules.create, {
      name: "Escritório",
      active: true,
      days: ESCRITORIO,
    });
    await hr.mutation(api.timeClockSchedules.setDefault, { workScheduleId: escritorio });
    await hr.mutation(api.timeClock.updateTimeClockSettings, {
      locationRequired: false,
      duplicateWindowMinutes: 0,
      entryReminderTime: "08:00",
      reminderWeekdays: [0, 1, 2, 3, 4, 5, 6],
    });

    setClock(NEXT_SUNDAY, "08:05");
    const sent = await t.run((ctx) => sendDueTimeClockReminders(ctx, Date.now()));
    expect(sent.entrada).toBe(0);

    for (const label of ["08:10", "12:00"]) {
      setClock(NEXT_SUNDAY, label);
      await worker.mutation(api.timeClockPunch.register, { clientPunchId: `c-${label}`, capturedAt: Date.now() });
    }
    setClock("2026-03-16", "08:05");
    const monday = await t.run((ctx) => sendDueTimeClockReminders(ctx, Date.now()));
    expect(monday.entrada).toBe(1);
    const sunday = await hr.query(api.timeClock.getPersonDay, { userId, date: NEXT_SUNDAY, today: "2026-03-16" });
    expect(sunday.day).toMatchObject({ dayOff: true, scheduleName: "Escritório", issues: [] });
    expect(sunday.day.items.map((item) => item.role)).toEqual(["entrada", "saida"]);
  });

  test("o horário contratual do AEJ é o da tabela do dia", async () => {
    const { hr, worker, userId } = await seed();
    const escritorio = await hr.mutation(api.timeClockSchedules.create, {
      name: "Escritório",
      active: true,
      days: ESCRITORIO,
    });
    await hr.mutation(api.timeClockSchedules.setDefault, { workScheduleId: escritorio });
    await hr.mutation(api.timeClock.updateTimeClockSettings, { locationRequired: false });
    await hr.mutation(api.timeClockFiles.setPersonCpf, { userId, cpf: "11144477735" });
    for (const [date, label] of [
      [TUESDAY, "08:00"],
      [TUESDAY, "18:00"],
      [THURSDAY, "08:00"],
      [THURSDAY, "17:00"],
    ] as const) {
      setClock(date, label);
      await worker.mutation(api.timeClockPunch.register, {
        clientPunchId: `${date}-${label}`,
        capturedAt: Date.now(),
      });
    }
    const aej = await hr.query(api.timeClockFiles.getAejData, { from: TUESDAY, to: THURSDAY });
    expect(aej.schedules.map((item) => item.code)).toEqual(["J1", "J2"]);
    expect(aej.schedules.map((item) => [item.schedule.endMinute, item.schedule.lunchMinutes])).toEqual([
      [at("18:00"), 72],
      [at("17:00"), 72],
    ]);
  });
});

describe("horários: vale de hoje em diante", () => {
  test("mudar os horários ou o horário da pessoa não muda os dias anteriores", async () => {
    const { hr, worker, userId } = await seed();
    const escritorio = await hr.mutation(api.timeClockSchedules.create, {
      name: "Escritório",
      active: true,
      days: ESCRITORIO,
    });
    const obra = await hr.mutation(api.timeClockSchedules.create, { name: "Obra", active: true, days: OBRA });
    await hr.mutation(api.timeClockSchedules.setDefault, { workScheduleId: escritorio });
    // O primeiro padrão vale também para trás (não havia outro).
    expect((await worker.query(api.timeClockPunch.getContext, { date: MONDAY })).scheduleName).toBe(
      "Escritório"
    );

    setClock(THURSDAY, "09:00");
    const later = ESCRITORIO.map((item) => (item ? day("09:00", "12:00", "13:00", "18:00") : null));
    await hr.mutation(api.timeClockSchedules.update, {
      workScheduleId: escritorio,
      name: "Escritório",
      active: true,
      days: later,
    });
    await hr.mutation(api.timeClockSchedules.assign, { userId, workScheduleId: obra });

    // Terça: o padrão com a semana da época.
    const before = await hr.query(api.timeClock.getPersonDay, { userId, date: TUESDAY, today: THURSDAY });
    expect(before.schedule).toMatchObject({ startMinute: at("08:00"), lunchMinutes: 72 });
    expect(before.day.scheduleName).toBe("Escritório");
    // Quinta em diante: o horário novo da pessoa; e o padrão com a semana nova.
    expect((await worker.query(api.timeClockPunch.getContext, { date: THURSDAY })).scheduleName).toBe("Obra");
    await hr.mutation(api.timeClockSchedules.assign, { userId, workScheduleId: null });
    const now = await worker.query(api.timeClockPunch.getContext, { date: THURSDAY });
    expect(now).toMatchObject({ scheduleName: "Escritório", schedule: { startMinute: at("09:00") } });
  });
});

describe("horários: migração da jornada antiga", () => {
  test("converte a jornada da empresa e as próprias sem mudar os dias anteriores", async () => {
    const { t, hr, worker, userId } = await seed();
    const company = {
      startMinute: at("08:00"),
      endMinute: at("18:00"),
      lunchMinutes: 60,
      lunchWindowStartMinute: at("11:00"),
      lunchWindowEndMinute: at("14:00"),
    };
    const own = {
      startMinute: at("06:00"),
      endMinute: at("15:00"),
      lunchMinutes: 60,
      lunchWindowStartMinute: at("11:30"),
      lunchWindowEndMinute: at("13:30"),
    };
    await runInPonto(t, async (ctx) => {
      await ctx.db.insert("clockScheduleChanges", {
        effectiveFrom: "2026-03-01",
        schedule: company,
        updatedAt: Date.now(),
      });
      await ctx.db.insert("clockScheduleChanges", {
        userId,
        effectiveFrom: "2026-03-02",
        schedule: own,
        updatedAt: Date.now(),
      });
    });
    // Antes da migração, a jornada antiga vale igual todos os dias.
    const legacy = await worker.query(api.timeClockPunch.getContext, { date: TUESDAY });
    expect(legacy).toMatchObject({ schedule: own, dayOff: false, scheduleName: null });
    expect(
      (await hr.query(api.timeClock.listClockPeople, {})).find((person) => person.userId === userId)
    ).toMatchObject({ workScheduleId: null, legacySchedule: own });

    const result = await t.mutation(internal.migrations.migrateWorkSchedules, {});
    expect(result).toEqual({ created: 2, companyMigrated: true, peopleMigrated: 1 });
    const view = await hr.query(api.timeClockSchedules.list, {});
    expect(view.schedules.map((row) => [row.name, row.isDefault, row.peopleCount])).toEqual([
      ["Horário da empresa", true, 0],
      ["Jornada própria 1", false, 1],
    ]);
    const companySchedule = view.schedules[0]!;
    // Dias dos lembretes (segunda a sexta), almoço no meio da faixa, livre.
    expect(companySchedule.days[0]).toBeNull();
    expect(companySchedule.days[1]).toEqual(day("08:00", "12:00", "13:00", "18:00", true));

    // Dias anteriores: a jornada antiga, exatamente (inclusive no domingo).
    const monday = await hr.query(api.timeClock.getPersonDay, { userId, date: MONDAY, today: TUESDAY });
    expect(monday.schedule).toEqual(own);
    expect(monday.day.scheduleName).toBeNull();
    const sunday = await hr.query(api.timeClock.getPersonDay, { userId, date: SUNDAY, today: TUESDAY });
    expect(sunday.day.dayOff).toBe(false);
    // De hoje em diante: o horário (a mesma jornada nos dias de trabalho, folga no fim de semana).
    const today = await worker.query(api.timeClockPunch.getContext, { date: TUESDAY });
    expect(today).toMatchObject({ scheduleName: "Jornada própria 1", dayOff: false });
    expect(today.schedule).toMatchObject({ startMinute: own.startMinute, endMinute: own.endMinute, lunchMinutes: 60 });
    expect((await worker.query(api.timeClockPunch.getContext, { date: NEXT_SUNDAY })).dayOff).toBe(true);

    // Idempotente.
    expect(await t.mutation(internal.migrations.migrateWorkSchedules, {})).toEqual({
      created: 0,
      companyMigrated: false,
      peopleMigrated: 0,
    });
  });
});
