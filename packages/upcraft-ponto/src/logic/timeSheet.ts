/**
 * Espelho de ponto do mês de uma pessoa (Portaria MTP 671/2021, art. 84):
 * por dia, o horário contratual, as marcações registradas no app (com o NSR),
 * as marcações tratadas (incluídas e desconsideradas, com o motivo) e a
 * duração da jornada realizada, com os totais do mês e os dias que pedem o RH.
 *
 * As marcações tratadas saem de `aejDayMarks`, a mesma leitura do AEJ: o
 * backend monta os itens do dia uma vez só (`fiscalDayItems`) para os dois, e
 * o espelho e o AEJ nunca discordam. A jornada é a soma dos pares completos de
 * entrada e saída, em minutos de relógio (sem hora noturna reduzida, horas
 * extras, DSR ou tolerâncias, que ficam para o cálculo das horas).
 *
 * Só funções puras: o backend lê os dados e monta o espelho, o web, o app e o
 * PDF mostram o que ele devolve.
 */

import { brtMinuteOfDay, formatMinute, type PunchRole, type WorkSchedule } from "./pontoDay";
import { aejDayMarks, contractualHours, type AejDayItem, type AejMarkKind } from "./repFiles";
import { WEEKDAY_SHORT_LABELS } from "./timeClockReminders";
import { WEEK_DISPLAY_ORDER, weekdayOfDate } from "./workSchedules";

// ---------------------------------------------------------------------------
// Entrada
// ---------------------------------------------------------------------------

/** Uma marcação ou horário informado do dia, como entra no AEJ. */
export type TimeSheetItemInput = AejDayItem & {
  /** NSR da marcação registrada no app; `null` = horário informado (incluído). */
  nsr: number | null;
  /** Motivo do RH ao definir o papel da marcação (não muda o AEJ). */
  roleNote: string | null;
};

export type TimeSheetDayInput = {
  date: string;
  /** O horário da pessoa dá folga neste dia da semana. */
  dayOff: boolean;
  /** Jornada da leitura do dia (na folga, a de referência, sem almoço). */
  schedule: WorkSchedule;
  items: TimeSheetItemInput[];
  /** Pendências do dia que pedem o RH (mensagens da leitura do dia). */
  issues: string[];
  /** Horários informados pela pessoa que o RH ainda não decidiu. */
  pendingRequests: number;
};

// ---------------------------------------------------------------------------
// Saída
// ---------------------------------------------------------------------------

export type TimeSheetPeriod = { startMinute: number; endMinute: number };

export type TimeSheetContractual = {
  /** Duração da jornada contratual, em minutos. */
  durationMinutes: number;
  periods: TimeSheetPeriod[];
};

/** Origem de uma marcação tratada: registrada no app ou incluída (horário informado). */
export type TimeSheetMarkOrigin = "original" | "included";

export type TimeSheetMark = {
  at: number;
  /** Minutos desde 00:00 (Brasília), sem os segundos. */
  minute: number;
  /** "E" entrada, "S" saída, "D" desconsiderada (como no AEJ). */
  kind: AejMarkKind;
  /** Número do par de entrada e saída. */
  seq: number;
  origin: TimeSheetMarkOrigin;
  nsr: number | null;
  role: PunchRole;
  /** Motivo da inclusão ou da desconsideração. */
  reason: string | null;
  roleNote: string | null;
};

export type TimeSheetDayStatus =
  /** Dia com jornada. */
  | "worked"
  /** Dia que pede o RH: marcação sem par, faltando ou horário informado pendente. */
  | "pending"
  /** Dia de trabalho que já passou sem nenhuma marcação. */
  | "absent"
  | "day_off"
  /** Hoje (o dia ainda não acabou). */
  | "open"
  | "future";

export type TimeSheetDay = {
  date: string;
  /** 0 = domingo. */
  weekday: number;
  dayOff: boolean;
  status: TimeSheetDayStatus;
  /** `null` na folga. */
  contractual: TimeSheetContractual | null;
  /** Marcações registradas no app, como foram feitas (com o NSR). */
  original: Array<{ nsr: number; at: number; minute: number }>;
  /** Marcações tratadas: entradas, saídas e desconsideradas, com as incluídas. */
  marks: TimeSheetMark[];
  /** Duração da jornada realizada (só pares completos de entrada e saída). */
  workedMinutes: number;
  /** O que o RH precisa olhar, em texto. */
  flags: string[];
};

export type TimeSheetTotals = {
  workedMinutes: number;
  contractualMinutes: number;
  workedDays: number;
  pendingDays: number;
  absentDays: number;
  includedMarks: number;
  disregardedMarks: number;
};

export type TimeSheet = {
  year: number;
  month: number;
  from: string;
  to: string;
  days: TimeSheetDay[];
  totals: TimeSheetTotals;
  /** Horário contratual da semana, juntando os dias iguais ("Seg a Sex: 08:00-12:00 13:00-17:00"). */
  weekly: Array<{ weekdays: number[]; text: string }>;
};

// ---------------------------------------------------------------------------
// Textos
// ---------------------------------------------------------------------------

export const TIME_SHEET_STATUS_LABEL: Record<TimeSheetDayStatus, string> = {
  worked: "",
  pending: "Pendente",
  absent: "Sem marcação",
  day_off: "Folga",
  open: "Em andamento",
  future: "",
};

export const TIME_SHEET_MARK_LABEL = {
  original: "Original",
  included: "Incluída",
  disregarded: "Desconsiderada",
} as const;

const UNPAIRED_FLAG = "Marcação sem par: a jornada conta só os pares completos";

const MONTH_NAMES = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
] as const;

/** "Março de 2026". */
export function timeSheetMonthLabel(year: number, month: number): string {
  return `${MONTH_NAMES[month - 1] ?? ""} de ${year}`;
}

/** "10/03/2026" para "2026-03-10". */
export function formatSheetDate(date: string): string {
  const [year, month, day] = date.split("-");
  return `${day}/${month}/${year}`;
}

/** "10/03/2026 14:05" em Brasília (sem horário de verão: -3 h fixo). */
export function formatSheetDateTime(ms: number): string {
  const wall = new Date(ms - 3 * 60 * 60 * 1000).toISOString();
  return `${formatSheetDate(wall.slice(0, 10))} ${wall.slice(11, 16)}`;
}

/** "espelho-ponto-2026-03-edilson-bispo.pdf". */
export function timeSheetFileName(personName: string, year: number, month: number): string {
  const slug = personName
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `espelho-ponto-${year}-${String(month).padStart(2, "0")}${slug ? `-${slug}` : ""}.pdf`;
}

/** "08:00-12:00 13:00-17:00"; "Folga" sem horário contratual. */
export function describeContractual(contractual: TimeSheetContractual | null): string {
  if (!contractual) return "Folga";
  return contractual.periods
    .map((period) => `${formatMinute(period.startMinute)}-${formatMinute(period.endMinute)}`)
    .join(" ");
}

/** "07:02-12:00 13:00-17:00*" (`*` = horário incluído; "__:__" = sem o par). */
export function describeTreatedPairs(marks: TimeSheetMark[]): string {
  const pairs = new Map<number, { entry?: TimeSheetMark; exit?: TimeSheetMark }>();
  for (const mark of marks) {
    if (mark.kind === "D") continue;
    const pair = pairs.get(mark.seq) ?? {};
    if (mark.kind === "E" && !pair.entry) pair.entry = mark;
    else if (mark.kind === "S" && !pair.exit) pair.exit = mark;
    pairs.set(mark.seq, pair);
  }
  const label = (mark: TimeSheetMark | undefined) =>
    mark ? `${formatMinute(mark.minute)}${mark.origin === "included" ? "*" : ""}` : "__:__";
  return [...pairs.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, pair]) => `${label(pair.entry)}-${label(pair.exit)}`)
    .join(" ");
}

/** Notas do dia: o que foi incluído, desconsiderado ou teve o papel definido pelo RH. */
export function treatmentNotes(day: TimeSheetDay): string[] {
  const notes: string[] = [];
  for (const mark of day.marks) {
    const time = formatMinute(mark.minute);
    if (mark.kind === "D") {
      const nsr = mark.nsr !== null ? ` (NSR ${mark.nsr})` : "";
      notes.push(`${TIME_SHEET_MARK_LABEL.disregarded} ${time}${nsr}: ${mark.reason ?? "sem motivo"}`);
    } else if (mark.origin === "included") {
      notes.push(`${TIME_SHEET_MARK_LABEL.included} ${time}: ${mark.reason ?? "sem motivo"}`);
    } else if (mark.roleNote) {
      notes.push(`Tipo definido pelo RH ${time}: ${mark.roleNote}`);
    }
  }
  return notes;
}

// ---------------------------------------------------------------------------
// Montagem
// ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;

/** Minutos de relógio entre dois instantes, sem os segundos (como no AEJ). */
function clockMinutesBetween(from: number, to: number): number {
  return Math.floor(to / MINUTE_MS) - Math.floor(from / MINUTE_MS);
}

/** Soma os pares completos (uma entrada e uma saída depois dela) e conta os sem par. */
export function pairedMinutes(marks: Array<Pick<TimeSheetMark, "at" | "kind" | "seq">>): {
  workedMinutes: number;
  unpaired: number;
} {
  const pairs = new Map<number, { entries: number[]; exits: number[] }>();
  for (const mark of marks) {
    if (mark.kind === "D") continue;
    const pair = pairs.get(mark.seq) ?? { entries: [], exits: [] };
    (mark.kind === "E" ? pair.entries : pair.exits).push(mark.at);
    pairs.set(mark.seq, pair);
  }
  let workedMinutes = 0;
  let unpaired = 0;
  for (const { entries, exits } of pairs.values()) {
    const [entry] = entries;
    const [exit] = exits;
    if (entries.length === 1 && exits.length === 1 && entry! < exit!) {
      workedMinutes += clockMinutesBetween(entry!, exit!);
    } else {
      unpaired += entries.length + exits.length;
    }
  }
  return { workedMinutes, unpaired };
}

function toContractual(schedule: WorkSchedule): TimeSheetContractual {
  const hours = contractualHours(schedule);
  return {
    durationMinutes: hours.durationMinutes,
    periods: hours.pairs.map(([startMinute, endMinute]) => ({ startMinute, endMinute })),
  };
}

/** Um dia do espelho. `today` decide o dia em andamento e os dias futuros. */
export function buildTimeSheetDay(input: TimeSheetDayInput, today: string): TimeSheetDay {
  // Mesma ordem que `aejDayMarks` usa (a ordenação é estável): a marca i é o item i.
  const items = [...input.items].sort((a, b) => a.at - b.at);
  const aejMarks = aejDayMarks(items, "");
  const marks: TimeSheetMark[] = items.map((item, index) => {
    const mark = aejMarks[index]!;
    return {
      at: item.at,
      minute: brtMinuteOfDay(item.at),
      kind: mark.kind,
      seq: mark.seq,
      origin: item.informed ? "included" : "original",
      nsr: item.nsr,
      role: item.role,
      reason: mark.reason,
      roleNote: item.roleNote?.trim() || null,
    };
  });
  const original = items
    .filter((item): item is TimeSheetItemInput & { nsr: number } => item.nsr !== null)
    .map((item) => ({ nsr: item.nsr, at: item.at, minute: brtMinuteOfDay(item.at) }));
  const { workedMinutes, unpaired } = pairedMinutes(marks);
  const counted = marks.some((mark) => mark.kind !== "D");
  const open = input.date === today;
  const future = input.date > today;

  const flags: string[] = [];
  if (!future) {
    flags.push(...input.issues);
    if (unpaired > 0 && !open) flags.push(UNPAIRED_FLAG);
    if (input.pendingRequests > 0) {
      flags.push(
        input.pendingRequests === 1
          ? "1 horário informado aguardando o RH"
          : `${input.pendingRequests} horários informados aguardando o RH`
      );
    }
  }

  let status: TimeSheetDayStatus;
  if (future) status = "future";
  else if (flags.length > 0) status = "pending";
  else if (open) status = "open";
  else if (counted) status = "worked";
  else status = input.dayOff ? "day_off" : "absent";

  return {
    date: input.date,
    weekday: weekdayOfDate(input.date),
    dayOff: input.dayOff,
    status,
    contractual: input.dayOff ? null : toContractual(input.schedule),
    original,
    marks,
    workedMinutes,
    flags,
  };
}

/** Datas "YYYY-MM-DD" do mês. */
export function monthDates(year: number, month: number): string[] {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  return Array.from({ length: last }, (_, index) => `${year}-${pad(month)}-${pad(index + 1)}`);
}

/** O horário contratual da semana pelo último dia de cada dia da semana no mês. */
function weeklySummary(days: TimeSheetDay[]): TimeSheet["weekly"] {
  const byWeekday = new Map<number, string>();
  for (const day of days) byWeekday.set(day.weekday, describeContractual(day.contractual));
  const groups = new Map<string, number[]>();
  for (const weekday of WEEK_DISPLAY_ORDER) {
    const text = byWeekday.get(weekday);
    if (text === undefined) continue;
    groups.set(text, [...(groups.get(text) ?? []), weekday]);
  }
  return [...groups].map(([text, weekdays]) => ({ weekdays, text }));
}

/** "Seg Ter Qua: 08:00-12:00 13:00-17:00 · Sáb Dom: Folga". */
export function describeWeekly(weekly: TimeSheet["weekly"]): string {
  return weekly
    .map(({ weekdays, text }) => `${weekdays.map((day) => WEEKDAY_SHORT_LABELS[day]).join(" ")}: ${text}`)
    .join(" · ");
}

/**
 * O espelho do mês. `days` traz cada data do mês, com ou sem marcação (cada
 * dia precisa da jornada que valia nele); `today` é a data de hoje em Brasília.
 */
export function buildTimeSheet(input: {
  year: number;
  month: number;
  today: string;
  days: TimeSheetDayInput[];
}): TimeSheet {
  const dates = monthDates(input.year, input.month);
  const byDate = new Map(input.days.map((day) => [day.date, day]));
  const missing = dates.filter((date) => !byDate.has(date));
  if (missing.length > 0) throw new Error(`Espelho sem os dias ${missing.join(", ")}`);

  const days = dates.map((date) => buildTimeSheetDay(byDate.get(date)!, input.today));
  const totals: TimeSheetTotals = {
    workedMinutes: 0,
    contractualMinutes: 0,
    workedDays: 0,
    pendingDays: 0,
    absentDays: 0,
    includedMarks: 0,
    disregardedMarks: 0,
  };
  for (const day of days) {
    totals.workedMinutes += day.workedMinutes;
    totals.contractualMinutes += day.contractual?.durationMinutes ?? 0;
    if (day.marks.some((mark) => mark.kind !== "D")) totals.workedDays += 1;
    if (day.status === "pending") totals.pendingDays += 1;
    if (day.status === "absent") totals.absentDays += 1;
    totals.includedMarks += day.marks.filter((mark) => mark.origin === "included" && mark.kind !== "D").length;
    totals.disregardedMarks += day.marks.filter((mark) => mark.kind === "D").length;
  }
  return {
    year: input.year,
    month: input.month,
    from: dates[0]!,
    to: dates[dates.length - 1]!,
    days,
    totals,
    weekly: weeklySummary(days),
  };
}

/** O que falta do trabalhador para o espelho sair completo (art. 84, II). */
export const TIME_SHEET_WORKER_MISSING = {
  cpf: "CPF da pessoa (Configurar → Quem bate ponto).",
  admissionDate: "Data de admissão da pessoa.",
  jobTitle: "Cargo ou função da pessoa.",
} as const;

/**
 * O que falta para o espelho sair completo: a identificação do empregador
 * (`employerBlocking`, quando ela falta) e os dados do trabalhador.
 */
export function timeSheetMissing(
  worker: { cpf: string | null; admissionDate: string | null; jobTitle: string | null },
  employerBlocking: string[]
): string[] {
  const missing = [...employerBlocking];
  if (!worker.cpf) missing.push(TIME_SHEET_WORKER_MISSING.cpf);
  if (!worker.admissionDate) missing.push(TIME_SHEET_WORKER_MISSING.admissionDate);
  if (!worker.jobTitle) missing.push(TIME_SHEET_WORKER_MISSING.jobTitle);
  return missing;
}
