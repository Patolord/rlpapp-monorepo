/**
 * Rascunho do editor de horários (RH > Ponto > Horários): os horários de cada
 * dia como o operador digita ("HH:MM", vazio = sem horário) e a conversão para
 * a semana que o backend recebe (`@rlpapp/shared/rh/workSchedules`).
 */
import { formatMinute, parseClockLabel } from "@rlpapp/shared/rh/pontoDay";
import {
  scheduleDayError,
  WEEK_DISPLAY_ORDER,
  WEEKDAY_LONG_LABELS,
  type ScheduleDay,
  type WeekSchedule,
} from "@rlpapp/shared/rh/workSchedules";

export type DayDraft = {
  entry1: string;
  exit1: string;
  entry2: string;
  exit2: string;
  freeLunch: boolean;
};

/** Uma posição por dia da semana, como `Date#getDay()` (0 = domingo). */
export type WeekDraft = DayDraft[];

export const EMPTY_DAY_DRAFT: DayDraft = { entry1: "", exit1: "", entry2: "", exit2: "", freeLunch: false };

export function emptyWeekDraft(): WeekDraft {
  return Array.from({ length: 7 }, () => ({ ...EMPTY_DAY_DRAFT }));
}

export function toDayDraft(day: ScheduleDay | null): DayDraft {
  if (!day) return { ...EMPTY_DAY_DRAFT };
  const [first, second] = day.periods;
  return {
    entry1: first ? formatMinute(first.startMinute) : "",
    exit1: first ? formatMinute(first.endMinute) : "",
    entry2: second ? formatMinute(second.startMinute) : "",
    exit2: second ? formatMinute(second.endMinute) : "",
    freeLunch: day.freeLunch,
  };
}

export function toWeekDraft(week: WeekSchedule): WeekDraft {
  return Array.from({ length: 7 }, (_, weekday) => toDayDraft(week[weekday] ?? null));
}

/** Dia do rascunho: `null` = folga (tudo vazio); `error` quando não fecha. */
export function parseDayDraft(draft: DayDraft): { day: ScheduleDay | null; error: string | null } {
  const texts = [draft.entry1, draft.exit1, draft.entry2, draft.exit2].map((text) => text.trim());
  if (texts.every((text) => text === "")) return { day: null, error: null };
  const [entry1, exit1, entry2, exit2] = texts.map((text) => (text === "" ? null : parseClockLabel(text)));
  if (texts.some((text, index) => text !== "" && [entry1, exit1, entry2, exit2][index] === null)) {
    return { day: null, error: "Horário inválido" };
  }
  if (entry1 === null || exit1 === null) {
    return { day: null, error: "Preencha a entrada 1 e a saída 1" };
  }
  if ((entry2 === null) !== (exit2 === null)) {
    return { day: null, error: "Preencha a entrada 2 e a saída 2, ou nenhuma das duas" };
  }
  const periods = [{ startMinute: entry1!, endMinute: exit1! }];
  if (entry2 !== null && exit2 !== null) periods.push({ startMinute: entry2, endMinute: exit2 });
  const day: ScheduleDay = { periods, freeLunch: periods.length === 2 && draft.freeLunch };
  return { day, error: scheduleDayError(day) };
}

/**
 * Semana do rascunho, com o erro de cada dia (na posição do dia) e o primeiro
 * erro com o nome do dia. `days` só sai quando a semana inteira fecha.
 */
export function parseWeekDraft(week: WeekDraft): {
  days: WeekSchedule | null;
  errors: Array<string | null>;
  error: string | null;
} {
  const parsed = week.map(parseDayDraft);
  const errors = parsed.map((item) => item.error);
  const firstBad = WEEK_DISPLAY_ORDER.find((weekday) => errors[weekday]);
  if (firstBad !== undefined) {
    return { days: null, errors, error: `${WEEKDAY_LONG_LABELS[firstBad]}: ${errors[firstBad]!.toLowerCase()}` };
  }
  const days = parsed.map((item) => item.day);
  if (days.every((day) => day === null)) {
    return { days: null, errors, error: "Informe pelo menos um dia de trabalho" };
  }
  return { days, errors, error: null };
}
