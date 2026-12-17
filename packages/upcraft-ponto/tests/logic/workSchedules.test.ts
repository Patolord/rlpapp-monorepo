import { describe, expect, test } from "vitest";
import {
  classifyDay,
  DEFAULT_WORK_SCHEDULE,
  parseClockLabel,
  planNextPunch,
  type DayItemInput,
} from "../../src/logic/pontoDay";
import { contractualHours, scheduleKey } from "../../src/logic/repFiles";
import {
  dayWorkMinutes,
  describeWeekSchedule,
  formatDuration,
  legacyReadingWeek,
  readingSchedule,
  readingWeek,
  sameWeekSchedule,
  scheduleDayError,
  scheduleForDate,
  scheduleForWeekday,
  weekdayOfDate,
  weekFromLegacy,
  weekScheduleError,
  weekWorkMinutes,
  workScheduleNameError,
  type ScheduleDay,
  type WeekSchedule,
} from "../../src/logic/workSchedules";

const at = (label: string) => parseClockLabel(label)!;

function day(e1: string, s1: string, e2?: string, s2?: string, freeLunch = false): ScheduleDay {
  const periods = [{ startMinute: at(e1), endMinute: at(s1) }];
  if (e2 && s2) periods.push({ startMinute: at(e2), endMinute: at(s2) });
  return { periods, freeLunch };
}

/** "Horário Comercial Escritório": seg a qua até 18:00, qui e sex até 17:00. */
const escritorio: WeekSchedule = [
  null,
  day("08:00", "12:00", "13:12", "18:00"),
  day("08:00", "12:00", "13:12", "18:00"),
  day("08:00", "12:00", "13:12", "18:00"),
  day("08:00", "12:00", "13:12", "17:00"),
  day("08:00", "12:00", "13:12", "17:00"),
  null,
];

function punches(...labels: string[]): DayItemInput[] {
  return labels.map((label, index) => ({ id: `p${index}`, minute: at(label), source: "punch" }));
}

describe("horário semanal", () => {
  test("totais do dia e da semana", () => {
    expect(formatDuration(dayWorkMinutes(escritorio[1]!))).toBe("8:48");
    expect(formatDuration(dayWorkMinutes(escritorio[4]!))).toBe("7:48");
    expect(dayWorkMinutes(null)).toBe(0);
    expect(formatDuration(weekWorkMinutes(escritorio))).toBe("42:00");
  });

  test("resume a semana juntando os dias iguais", () => {
    expect(describeWeekSchedule(escritorio)).toBe(
      "Seg Ter Qua: 08:00-12:00 13:12-18:00 Qui Sex: 08:00-12:00 13:12-17:00 Dom Sáb: Folga"
    );
    const meioPeriodo: WeekSchedule = [null, ...escritorio.slice(1, 6), day("08:00", "12:00")];
    expect(describeWeekSchedule(meioPeriodo)).toBe(
      "Seg Ter Qua: 08:00-12:00 13:12-18:00 Qui Sex: 08:00-12:00 13:12-17:00 Sáb: 08:00-12:00 Dom: Folga"
    );
  });

  test("valida o dia, a semana e o nome", () => {
    expect(weekScheduleError(escritorio)).toBeNull();
    expect(scheduleDayError(day("12:00", "08:00"))).toMatch(/depois da entrada/);
    expect(scheduleDayError(day("08:00", "12:00", "11:00", "17:00"))).toMatch(/entrada 2/);
    expect(scheduleDayError(day("08:00", "12:00", "12:10", "17:00"))).toMatch(/15 min/);
    expect(scheduleDayError({ periods: [], freeLunch: false })).toMatch(/períodos/);
    expect(weekScheduleError(Array(7).fill(null))).toMatch(/pelo menos um dia/);
    expect(weekScheduleError(escritorio.slice(0, 6))).toMatch(/7 dias/);
    const broken = [...escritorio];
    broken[3] = day("18:00", "08:00");
    expect(weekScheduleError(broken)).toMatch(/^4ª feira: /);
    expect(workScheduleNameError("  ")).toMatch(/nome/);
    expect(workScheduleNameError("Horário Comercial Obra")).toBeNull();
  });

  test("compara semanas ignorando o almoço livre sem intervalo", () => {
    const a: WeekSchedule = [...escritorio];
    a[6] = { periods: [{ startMinute: at("08:00"), endMinute: at("12:00") }], freeLunch: true };
    const b: WeekSchedule = [...escritorio];
    b[6] = day("08:00", "12:00");
    expect(sameWeekSchedule(a, b)).toBe(true);
    expect(sameWeekSchedule(escritorio, b)).toBe(false);
  });
});

describe("jornada do dia para a leitura", () => {
  test("almoço no horário da tabela", () => {
    expect(readingSchedule(escritorio[1]!)).toEqual({
      startMinute: at("08:00"),
      endMinute: at("18:00"),
      lunchMinutes: 72,
      lunchWindowStartMinute: at("12:00"),
      lunchWindowEndMinute: at("13:12"),
    });
  });

  test("almoço livre: faixa de 1 h de cada lado, centrada na tabela", () => {
    const free = readingSchedule(day("07:00", "12:00", "13:00", "16:30", true));
    expect(free).toMatchObject({
      lunchMinutes: 60,
      lunchWindowStartMinute: at("11:00"),
      lunchWindowEndMinute: at("14:00"),
    });
    // O horário contratual do AEJ sai igual ao da tabela.
    expect(contractualHours(free).pairs).toEqual([
      [at("07:00"), at("12:00")],
      [at("13:00"), at("16:30")],
    ]);
    // Período curto: a faixa encolhe dos dois lados.
    const short = readingSchedule(day("11:30", "12:00", "13:00", "18:00", true));
    expect(short.lunchWindowStartMinute).toBe(at("11:30"));
    expect(short.lunchWindowEndMinute).toBe(at("13:30"));
    expect(contractualHours(short).pairs[0]).toEqual([at("11:30"), at("12:00")]);
  });

  test("dia sem intervalo não tem almoço", () => {
    expect(readingSchedule(day("08:00", "12:00"))).toMatchObject({ lunchMinutes: 0 });
    expect(contractualHours(readingSchedule(day("08:00", "12:00")))).toEqual({
      durationMinutes: 240,
      pairs: [[at("08:00"), at("12:00")]],
    });
  });

  test("dia da semana pela data", () => {
    expect(weekdayOfDate("2026-12-14")).toBe(1); // segunda
    expect(weekdayOfDate("2026-12-20")).toBe(0); // domingo
    const week = readingWeek(escritorio);
    expect(scheduleForDate(week, "2026-12-17")).toEqual({ schedule: week[4], dayOff: false });
    expect(scheduleForDate(week, "2026-12-15").schedule.endMinute).toBe(at("18:00"));
  });

  test("folga lê pela entrada e saída do primeiro dia de trabalho, sem almoço", () => {
    const sunday = scheduleForWeekday(readingWeek(escritorio), 0);
    expect(sunday).toEqual({
      dayOff: true,
      schedule: {
        startMinute: at("08:00"),
        endMinute: at("18:00"),
        lunchMinutes: 0,
        lunchWindowStartMinute: at("08:00"),
        lunchWindowEndMinute: at("18:00"),
      },
    });
    // Quem trabalhou na folga sem almoçar não fica com pendência de almoço.
    const worked = classifyDay({ items: punches("08:02", "12:01"), schedule: sunday.schedule, open: false });
    expect(worked.slots.entrada?.minute).toBe(at("08:02"));
    expect(worked.slots.saida?.minute).toBe(at("12:01"));
    expect(worked.issues).toEqual([]);
    // Com saída e volta, o intervalo é lido como almoço (não como duas extras).
    const withBreak = classifyDay({
      items: punches("08:00", "12:00", "13:00", "17:00"),
      schedule: sunday.schedule,
      open: false,
    });
    expect(withBreak.items.map((item) => item.role)).toEqual([
      "entrada",
      "almoco_saida",
      "almoco_retorno",
      "saida",
    ]);
    expect(withBreak.issues).toEqual([]);
  });

  test("dia sem intervalo: a saída não pergunta pelo almoço", () => {
    const saturday = readingSchedule(day("08:00", "12:00"));
    const plan = planNextPunch({ items: punches("08:00"), schedule: saturday, nowMinute: at("12:00") });
    expect(plan.role).toBe("saida");
    expect(plan.prompt).toBeNull();
    // Mas quem saiu para almoçar e não voltou ainda tem a volta pendente.
    const out = classifyDay({ items: punches("08:00", "10:00", "12:00"), schedule: saturday, open: false });
    expect(out.issues.map((issue) => issue.code)).toContain("missing");
  });

  test("a jornada antiga vale igual todos os dias", () => {
    const week = legacyReadingWeek(DEFAULT_WORK_SCHEDULE);
    expect(week).toHaveLength(7);
    expect(scheduleForWeekday(week, 0)).toEqual({ schedule: DEFAULT_WORK_SCHEDULE, dayOff: false });
  });
});

describe("conversão da jornada antiga", () => {
  test("almoço no meio da faixa, livre, nos dias de trabalho", () => {
    const week = weekFromLegacy(DEFAULT_WORK_SCHEDULE, [1, 2, 3, 4, 5]);
    expect(week[0]).toBeNull();
    expect(week[6]).toBeNull();
    expect(week[1]).toEqual(day("07:00", "12:00", "13:00", "17:00", true));
    // A leitura dos dias de trabalho fica igual à da jornada antiga.
    expect(readingSchedule(week[1]!)).toEqual(DEFAULT_WORK_SCHEDULE);
    expect(scheduleKey(readingSchedule(week[1]!))).toBe(scheduleKey(DEFAULT_WORK_SCHEDULE));
    expect(weekFromLegacy({ ...DEFAULT_WORK_SCHEDULE, lunchMinutes: 0 }, [1])[1]).toEqual(
      day("07:00", "17:00")
    );
  });
});
