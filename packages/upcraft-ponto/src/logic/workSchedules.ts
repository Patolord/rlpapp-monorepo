/**
 * Ponto: horários (jornadas semanais com nome, "Horário Comercial Obra").
 *
 * Um horário diz, para cada dia da semana, os períodos de trabalho (Entrada 1 /
 * Saída 1 e, com intervalo, Entrada 2 / Saída 2) ou folga. A leitura do dia
 * (`pontoDay.ts`) recebe a jornada daquele dia já convertida (`WorkSchedule`):
 * entrada, saída, duração do almoço e a faixa em que o almoço acontece.
 *
 * Usado pelo backend (resolver a jornada de cada pessoa na data), pelo painel
 * do RH (editor de horários) e pelo app (jornada do dia sem internet).
 */

import { DEFAULT_WORK_SCHEDULE, formatMinute, type WorkSchedule } from "./pontoDay";
import { WEEKDAY_SHORT_LABELS } from "./timeClockReminders";

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

/** Um período de trabalho, em minutos desde 00:00 (Brasília). */
export type SchedulePeriod = { startMinute: number; endMinute: number };

/** Um dia de trabalho: um período (sem intervalo) ou dois (com almoço). */
export type ScheduleDay = {
  periods: SchedulePeriod[];
  /**
   * Almoço livre: o horário do almoço pode variar (até 1 h antes ou depois do
   * previsto); só a duração conta. Sem ela, o almoço é no horário da tabela.
   */
  freeLunch: boolean;
};

/** Uma posição por dia da semana, como `Date#getDay()` (0 = domingo); `null` = folga. */
export type WeekSchedule = Array<ScheduleDay | null>;

/**
 * A semana já convertida para a leitura do dia (`null` = folga). É o que o
 * backend resolve para uma pessoa numa data: de um horário, ou da jornada
 * antiga (igual todos os dias).
 */
export type ReadingWeek = Array<WorkSchedule | null>;

/** A jornada de um dia para a leitura e se o dia é de folga. */
export type DaySchedule = { schedule: WorkSchedule; dayOff: boolean };

/** Tipos de horário. Só o semanal por enquanto. */
export const WORK_SCHEDULE_KINDS = ["weekly"] as const;
export type WorkScheduleKind = (typeof WORK_SCHEDULE_KINDS)[number];
export const WORK_SCHEDULE_KIND_LABEL: Record<WorkScheduleKind, string> = { weekly: "Semanal" };

/** Ordem dos dias na tela (segunda primeiro). */
export const WEEK_DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

export const WEEKDAY_LONG_LABELS: Record<number, string> = {
  0: "Domingo",
  1: "2ª feira",
  2: "3ª feira",
  3: "4ª feira",
  4: "5ª feira",
  5: "6ª feira",
  6: "Sábado",
};

export const MAX_WORK_SCHEDULE_NAME_LENGTH = 80;

/** Quanto o almoço livre pode andar antes ou depois do horário da tabela. */
export const FREE_LUNCH_MARGIN_MINUTES = 60;

/** Menor intervalo entre os dois períodos. */
export const MIN_LUNCH_MINUTES = 15;

const DAY_MINUTES = 24 * 60;

// ---------------------------------------------------------------------------
// Totais
// ---------------------------------------------------------------------------

/** Minutos trabalhados no dia (a soma dos períodos); folga = 0. */
export function dayWorkMinutes(day: ScheduleDay | null): number {
  if (!day) return 0;
  return day.periods.reduce((sum, period) => sum + (period.endMinute - period.startMinute), 0);
}

export function weekWorkMinutes(week: WeekSchedule): number {
  return week.reduce((sum, day) => sum + dayWorkMinutes(day), 0);
}

/** "8:48", "42:00". */
export function formatDuration(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Validação
// ---------------------------------------------------------------------------

function isMinute(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value < DAY_MINUTES;
}

/** Mensagem do primeiro problema do dia, ou `null` se estiver ok. */
export function scheduleDayError(day: ScheduleDay): string | null {
  if (day.periods.length < 1 || day.periods.length > 2) return "Informe um ou dois períodos";
  const times = day.periods.flatMap((period) => [period.startMinute, period.endMinute]);
  if (times.some((value) => !isMinute(value))) return "Horários inválidos";
  for (const period of day.periods) {
    if (period.endMinute <= period.startMinute) return "A saída precisa ser depois da entrada";
  }
  const [first, second] = day.periods;
  if (first && second) {
    if (second.startMinute <= first.endMinute) {
      return "A entrada 2 precisa ser depois da saída 1";
    }
    if (second.startMinute - first.endMinute < MIN_LUNCH_MINUTES) {
      return `O intervalo precisa ter pelo menos ${MIN_LUNCH_MINUTES} min`;
    }
  }
  return null;
}

/** Mensagem do primeiro problema da semana (com o dia), ou `null`. */
export function weekScheduleError(week: WeekSchedule): string | null {
  if (week.length !== 7) return "A semana precisa ter os 7 dias";
  for (const weekday of WEEK_DISPLAY_ORDER) {
    const day = week[weekday];
    if (!day) continue;
    const error = scheduleDayError(day);
    if (error) return `${WEEKDAY_LONG_LABELS[weekday]}: ${error.toLowerCase()}`;
  }
  if (week.every((day) => day === null)) return "Informe pelo menos um dia de trabalho";
  return null;
}

/** Nome sem espaços sobrando; mensagem de erro quando não serve. */
export function workScheduleNameError(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Informe o nome do horário";
  if (trimmed.length > MAX_WORK_SCHEDULE_NAME_LENGTH) {
    return `Nome com até ${MAX_WORK_SCHEDULE_NAME_LENGTH} caracteres`;
  }
  return null;
}

/** Dia com o almoço livre só quando há intervalo. */
export function normalizeScheduleDay(day: ScheduleDay): ScheduleDay {
  return {
    periods: day.periods.map((period) => ({
      startMinute: period.startMinute,
      endMinute: period.endMinute,
    })),
    freeLunch: day.periods.length === 2 && day.freeLunch,
  };
}

export function normalizeWeekSchedule(week: WeekSchedule): WeekSchedule {
  return week.map((day) => (day ? normalizeScheduleDay(day) : null));
}

export function sameWeekSchedule(a: WeekSchedule, b: WeekSchedule): boolean {
  return JSON.stringify(normalizeWeekSchedule(a)) === JSON.stringify(normalizeWeekSchedule(b));
}

// ---------------------------------------------------------------------------
// Leitura do dia
// ---------------------------------------------------------------------------

/**
 * Jornada de um dia de trabalho para a leitura. Com intervalo, o almoço tem a
 * duração da tabela e acontece no horário dela (ou, com almoço livre, numa
 * faixa até 1 h maior de cada lado, sempre centrada no horário da tabela, para
 * o horário contratual do AEJ sair igual ao da tabela). Sem intervalo, não há
 * almoço (`lunchMinutes` 0).
 */
export function readingSchedule(day: ScheduleDay): WorkSchedule {
  const [first, second] = day.periods;
  if (!first) return { ...DEFAULT_WORK_SCHEDULE };
  if (!second) {
    return {
      startMinute: first.startMinute,
      endMinute: first.endMinute,
      lunchMinutes: 0,
      lunchWindowStartMinute: first.startMinute,
      lunchWindowEndMinute: first.endMinute,
    };
  }
  const margin = day.freeLunch
    ? Math.min(
        FREE_LUNCH_MARGIN_MINUTES,
        first.endMinute - first.startMinute,
        second.endMinute - second.startMinute
      )
    : 0;
  return {
    startMinute: first.startMinute,
    endMinute: second.endMinute,
    lunchMinutes: second.startMinute - first.endMinute,
    lunchWindowStartMinute: first.endMinute - margin,
    lunchWindowEndMinute: second.startMinute + margin,
  };
}

export function readingWeek(week: WeekSchedule): ReadingWeek {
  return week.map((day) => (day ? readingSchedule(day) : null));
}

/** A jornada antiga (uma só, igual todos os dias) como semana de leitura. */
export function legacyReadingWeek(schedule: WorkSchedule): ReadingWeek {
  return Array.from({ length: 7 }, () => ({ ...schedule }));
}

/**
 * Jornada de um dia da semana. Na folga, a leitura usa a entrada e a saída do
 * primeiro dia de trabalho da semana (segunda primeiro), sem almoço previsto:
 * quem trabalha na folga não fica com "sem almoço" pendente.
 */
export function scheduleForWeekday(week: ReadingWeek, weekday: number): DaySchedule {
  const own = week[weekday];
  if (own) return { schedule: own, dayOff: false };
  const reference =
    WEEK_DISPLAY_ORDER.map((day) => week[day]).find((day): day is WorkSchedule => Boolean(day)) ??
    DEFAULT_WORK_SCHEDULE;
  return {
    schedule: {
      startMinute: reference.startMinute,
      endMinute: reference.endMinute,
      lunchMinutes: 0,
      lunchWindowStartMinute: reference.startMinute,
      lunchWindowEndMinute: reference.endMinute,
    },
    dayOff: true,
  };
}

/** Dia da semana de "YYYY-MM-DD" (0 = domingo). */
export function weekdayOfDate(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

export function scheduleForDate(week: ReadingWeek, date: string): DaySchedule {
  return scheduleForWeekday(week, weekdayOfDate(date));
}

// ---------------------------------------------------------------------------
// Conversão da jornada antiga
// ---------------------------------------------------------------------------

/**
 * Horário a partir da jornada antiga (entrada e saída fixas, almoço livre numa
 * faixa): o almoço vai para o meio da faixa, com almoço livre, nos dias de
 * trabalho; os demais ficam de folga.
 */
export function weekFromLegacy(schedule: WorkSchedule, workdays: readonly number[]): WeekSchedule {
  let day: ScheduleDay;
  if (schedule.lunchMinutes <= 0) {
    day = { periods: [{ startMinute: schedule.startMinute, endMinute: schedule.endMinute }], freeLunch: false };
  } else {
    const window = schedule.lunchWindowEndMinute - schedule.lunchWindowStartMinute;
    const lunchStart =
      schedule.lunchWindowStartMinute + Math.max(0, Math.floor((window - schedule.lunchMinutes) / 2));
    day = {
      periods: [
        { startMinute: schedule.startMinute, endMinute: lunchStart },
        { startMinute: lunchStart + schedule.lunchMinutes, endMinute: schedule.endMinute },
      ],
      freeLunch: true,
    };
  }
  const days = new Set(workdays);
  return Array.from({ length: 7 }, (_, weekday) => (days.has(weekday) ? normalizeScheduleDay(day) : null));
}

// ---------------------------------------------------------------------------
// Textos
// ---------------------------------------------------------------------------

/** "08:00-12:00 13:12-18:00" ou "Folga". */
export function describeScheduleDay(day: ScheduleDay | null): string {
  if (!day) return "Folga";
  return day.periods
    .map((period) => `${formatMinute(period.startMinute)}-${formatMinute(period.endMinute)}`)
    .join(" ");
}

/**
 * Resumo da semana, juntando os dias iguais: "Seg Ter Qua: 08:00-12:00
 * 13:12-18:00 Qui Sex: 08:00-12:00 13:12-17:00 Dom Sáb: Folga".
 */
export function describeWeekSchedule(week: WeekSchedule): string {
  const groups = new Map<string, number[]>();
  for (const weekday of WEEK_DISPLAY_ORDER) {
    const text = describeScheduleDay(week[weekday] ?? null);
    groups.set(text, [...(groups.get(text) ?? []), weekday]);
  }
  const folga = groups.get("Folga");
  groups.delete("Folga");
  if (folga) groups.set("Folga", folga);
  return [...groups]
    .map(([text, days]) => {
      const labels = [...days].sort((a, b) => a - b).map((day) => WEEKDAY_SHORT_LABELS[day]);
      return `${labels.join(" ")}: ${text}`;
    })
    .join(" ");
}
