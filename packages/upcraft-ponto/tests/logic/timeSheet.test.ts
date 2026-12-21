import { describe, expect, test } from "vitest";
import { DEFAULT_WORK_SCHEDULE, type PunchRole, type WorkSchedule } from "../../src/logic/pontoDay";
import { aejDayMarks, brtInstant } from "../../src/logic/repFiles";
import {
  buildTimeSheet,
  buildTimeSheetDay,
  describeContractual,
  describeTreatedPairs,
  describeWeekly,
  monthDates,
  pairedMinutes,
  treatmentNotes,
  type TimeSheetDayInput,
  type TimeSheetItemInput,
} from "../../src/logic/timeSheet";

const DAY = "2026-03-10"; // terça
const TODAY = "2026-04-15";

/** 07:00-17:00, almoço de 1 h no meio da faixa 11:00-14:00: 07:00-12:00 13:00-17:00. */
const SCHEDULE: WorkSchedule = DEFAULT_WORK_SCHEDULE;
const FOLGA: WorkSchedule = { ...SCHEDULE, lunchMinutes: 0, lunchWindowStartMinute: 420, lunchWindowEndMinute: 1020 };

let nsr = 0;
function punch(label: string, role: PunchRole, extra: Partial<TimeSheetItemInput> = {}): TimeSheetItemInput {
  const [h, m] = label.split(":").map(Number);
  nsr += 1;
  return {
    at: brtInstant(DAY, h! * 60 + m!) + 25_000, // segundos não contam
    role,
    informed: false,
    reason: null,
    nsr,
    roleNote: null,
    ...extra,
  };
}

function informed(label: string, role: PunchRole, reason: string): TimeSheetItemInput {
  return { ...punch(label, role), nsr: null, informed: true, reason };
}

function day(items: TimeSheetItemInput[], extra: Partial<TimeSheetDayInput> = {}): TimeSheetDayInput {
  return { date: DAY, dayOff: false, schedule: SCHEDULE, items, issues: [], pendingRequests: 0, ...extra };
}

describe("espelho: um dia", () => {
  test("marcações registradas e tratadas: repetida desconsiderada, horário incluído com motivo", () => {
    const result = buildTimeSheetDay(
      day([
        punch("07:02", "entrada"),
        punch("07:03", "repetida"),
        punch("12:00", "almoco_saida"),
        punch("13:00", "almoco_retorno"),
        informed("17:00", "saida", "Esqueceu de marcar a saída"),
      ]),
      TODAY
    );
    // Registradas: só as do app, com NSR, inclusive a repetida.
    expect(result.original.map((item) => item.nsr)).toHaveLength(4);
    expect(result.marks.map(({ kind, seq, origin }) => `${kind}${seq}${origin[0]}`)).toEqual([
      "E1o",
      "D1o",
      "S1o",
      "E2o",
      "S2i",
    ]);
    expect(result.marks[1]!.reason).toBe("Marcação repetida");
    expect(result.marks[4]!.reason).toBe("Esqueceu de marcar a saída");
    // 07:02-12:00 (4:58) + 13:00-17:00 (4:00), sem os segundos.
    expect(result.workedMinutes).toBe(298 + 240);
    expect(result.status).toBe("worked");
    expect(result.contractual).toEqual({
      durationMinutes: 540,
      periods: [
        { startMinute: 420, endMinute: 720 },
        { startMinute: 780, endMinute: 1020 },
      ],
    });
    expect(describeTreatedPairs(result.marks)).toBe("07:02-12:00 13:00-17:00*");
    expect(treatmentNotes(result)).toEqual([
      expect.stringMatching(/^Desconsiderada 07:03 \(NSR \d+\): Marcação repetida$/),
      "Incluída 17:00: Esqueceu de marcar a saída",
    ]);
  });

  test("as marcações tratadas são exatamente as do AEJ", () => {
    const items = [
      punch("13:00", "almoco_retorno"),
      punch("07:02", "entrada"),
      punch("12:00", "almoco_saida", { reason: "Saiu antes", roleNote: null }),
      { ...punch("09:00", "desconsiderada"), reason: "Toque por engano" },
      punch("17:10", "saida", { roleNote: "Saída confirmada pelo encarregado" }),
    ];
    const result = buildTimeSheetDay(day(items), TODAY);
    const aej = aejDayMarks(items, "J1");
    expect(result.marks.map(({ at, kind, seq, reason }) => ({ at, kind, seq, reason }))).toEqual(
      aej.map(({ at, kind, seq, reason }) => ({ at, kind, seq, reason }))
    );
    expect(treatmentNotes(result)).toContain("Tipo definido pelo RH 17:10: Saída confirmada pelo encarregado");
  });

  test("dia ímpar: a entrada sem saída não conta e o dia fica pendente", () => {
    const result = buildTimeSheetDay(
      day([punch("07:00", "entrada"), punch("12:00", "almoco_saida"), punch("13:00", "almoco_retorno")], {
        issues: ["Sem saída"],
      }),
      TODAY
    );
    expect(result.workedMinutes).toBe(300);
    expect(result.status).toBe("pending");
    expect(result.flags).toEqual([
      "Sem saída",
      "Marcação sem par: a jornada conta só os pares completos",
    ]);
    expect(describeTreatedPairs(result.marks)).toBe("07:00-12:00 13:00-__:__");
  });

  test("hoje: entrada sem saída ainda não é pendência", () => {
    const result = buildTimeSheetDay(day([punch("07:00", "entrada")]), DAY);
    expect(result.status).toBe("open");
    expect(result.flags).toEqual([]);
    expect(result.workedMinutes).toBe(0);
  });

  test("horário informado aguardando o RH deixa o dia pendente", () => {
    const result = buildTimeSheetDay(
      day([punch("07:00", "entrada"), punch("17:00", "saida")], { pendingRequests: 2 }),
      TODAY
    );
    expect(result.status).toBe("pending");
    expect(result.flags).toEqual(["2 horários informados aguardando o RH"]);
  });

  test("folga sem marcação, folga trabalhada, falta e dia futuro", () => {
    const folga = buildTimeSheetDay(day([], { dayOff: true, schedule: FOLGA }), TODAY);
    expect(folga.status).toBe("day_off");
    expect(folga.contractual).toBeNull();
    expect(describeContractual(folga.contractual)).toBe("Folga");

    const worked = buildTimeSheetDay(
      day([punch("08:00", "entrada"), punch("12:00", "saida")], { dayOff: true, schedule: FOLGA }),
      TODAY
    );
    expect(worked.status).toBe("worked");
    expect(worked.contractual).toBeNull();
    expect(worked.workedMinutes).toBe(240);

    expect(buildTimeSheetDay(day([]), TODAY).status).toBe("absent");
    const future = buildTimeSheetDay(day([], { issues: ["Sem entrada"] }), "2026-03-01");
    expect(future.status).toBe("future");
    expect(future.flags).toEqual([]);
  });

  test("pares: saída antes da entrada e duas saídas no mesmo par não contam", () => {
    const at = (minute: number) => brtInstant(DAY, minute);
    expect(
      pairedMinutes([
        { at: at(600), kind: "S", seq: 1 },
        { at: at(660), kind: "E", seq: 2 },
        { at: at(720), kind: "S", seq: 2 },
        { at: at(730), kind: "S", seq: 2 },
      ])
    ).toEqual({ workedMinutes: 0, unpaired: 4 });
  });
});

describe("espelho: o mês", () => {
  function monthInput(build: (date: string) => Partial<TimeSheetDayInput>): TimeSheetDayInput[] {
    return monthDates(2026, 3).map((date) => {
      const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
      const dayOff = weekday === 0 || weekday === 6;
      return {
        date,
        dayOff,
        schedule: dayOff ? FOLGA : SCHEDULE,
        items: [],
        issues: [],
        pendingRequests: 0,
        ...build(date),
      };
    });
  }

  test("totais, dias pendentes, faltas e o horário da semana", () => {
    const sheet = buildTimeSheet({
      year: 2026,
      month: 3,
      today: "2026-03-20",
      days: monthInput((date) => {
        if (date === "2026-03-02") {
          return {
            items: [
              { at: brtInstant(date, 420), role: "entrada", informed: false, reason: null, nsr: 1, roleNote: null },
              { at: brtInstant(date, 1020), role: "saida", informed: false, reason: null, nsr: 2, roleNote: null },
            ],
          };
        }
        if (date === "2026-03-03") {
          return {
            items: [
              { at: brtInstant(date, 420), role: "entrada", informed: false, reason: null, nsr: 3, roleNote: null },
              { at: brtInstant(date, 425), role: "repetida", informed: false, reason: null, nsr: 4, roleNote: null },
              { at: brtInstant(date, 960), role: "saida", informed: true, reason: "Esqueceu", nsr: null, roleNote: null },
            ],
          };
        }
        if (date === "2026-03-04") {
          return {
            items: [
              { at: brtInstant(date, 420), role: "entrada", informed: false, reason: null, nsr: 5, roleNote: null },
            ],
            issues: ["Sem saída"],
          };
        }
        return {};
      }),
    });

    expect(sheet.from).toBe("2026-03-01");
    expect(sheet.to).toBe("2026-03-31");
    expect(sheet.days).toHaveLength(31);
    expect(sheet.totals.workedMinutes).toBe(600 + 540);
    expect(sheet.totals.workedDays).toBe(3);
    expect(sheet.totals.pendingDays).toBe(1);
    expect(sheet.totals.includedMarks).toBe(1);
    expect(sheet.totals.disregardedMarks).toBe(1);
    // Dias úteis de 05/03 a 19/03 sem marcação (11 dias); o dia 20 é hoje.
    expect(sheet.totals.absentDays).toBe(11);
    // 22 dias úteis em março de 2026, 9 h cada.
    expect(sheet.totals.contractualMinutes).toBe(22 * 540);
    expect(sheet.days.find((d) => d.date === "2026-03-20")!.status).toBe("open");
    expect(sheet.days.find((d) => d.date === "2026-03-21")!.status).toBe("future");
    expect(describeWeekly(sheet.weekly)).toBe("Seg Ter Qua Qui Sex: 07:00-12:00 13:00-17:00 · Sáb Dom: Folga");
  });

  test("o mês precisa de todos os dias", () => {
    expect(() => buildTimeSheet({ year: 2026, month: 2, today: TODAY, days: [] })).toThrow(
      "Espelho sem os dias"
    );
  });
});
