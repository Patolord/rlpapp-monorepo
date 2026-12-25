/**
 * Previsão de caixa: os dias, a regra de quando cada valor pesa no caixa e a
 * conta do saldo dia a dia. Sem banco: o backend junta os valores
 * (`convex/model/cashflow/sources.ts`) e a tela só mostra o resultado.
 *
 * Todo dia é "YYYY-MM-DD" em Brasília, e a comparação de texto já é a de data.
 */

export const CASH_HORIZON_DAYS = 90;
/** Prazo suposto de quem não tem vencimento, até alguém informar outro. */
export const DEFAULT_RECEIVABLE_DAYS = 30;
export const DEFAULT_PAYABLE_DAYS = 30;
/** Depois disso o saldo informado está velho demais para confiar na previsão. */
export const BALANCE_STALE_DAYS = 7;

export const CASH_ENTRY_CATEGORIES = [
  "maintenance",
  "rent",
  "tax",
  "loan",
  "partners",
  "services",
  "vehicle",
  "other",
] as const;
export type CashEntryCategory = (typeof CASH_ENTRY_CATEGORIES)[number];

export const CASH_ENTRY_CATEGORY_LABELS: Record<CashEntryCategory, string> = {
  maintenance: "Contrato de manutenção",
  rent: "Aluguel e contas",
  tax: "Impostos e encargos",
  loan: "Empréstimo e financiamento",
  partners: "Sócios e PJ",
  services: "Serviços e sistemas",
  vehicle: "Veículos e combustível",
  other: "Outros",
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** Brasília sem horário de verão (desde 2019): UTC-3 o ano todo. */
const BRT_OFFSET_MS = -3 * 60 * 60 * 1000;

function toDay(utcMs: number): string {
  return new Date(utcMs).toISOString().slice(0, 10);
}

function utcOf(day: string): number {
  return Date.parse(`${day}T00:00:00Z`);
}

/** O dia, em Brasília, em que o instante cai. */
export function cashDayOf(at: number): string {
  return toDay(at + BRT_OFFSET_MS);
}

/** 00:00 em Brasília do dia, em ms UTC. */
export function cashDayStart(day: string): number {
  return utcOf(day) - BRT_OFFSET_MS;
}

export function isCashDay(value: string): boolean {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false;
  const at = utcOf(value);
  return Number.isFinite(at) && toDay(at) === value;
}

export function addCashDays(day: string, count: number): string {
  return toDay(utcOf(day) + count * DAY_MS);
}

export function cashDaysBetween(from: string, to: string): number {
  return Math.round((utcOf(to) - utcOf(from)) / DAY_MS);
}

/** "YYYY-MM" do dia. */
export function cashMonthOf(day: string): string {
  return day.slice(0, 7);
}

export function addCashMonths(month: string, count: number): string {
  const [year, number] = month.split("-").map(Number) as [number, number];
  return toDay(Date.UTC(year, number - 1 + count, 1)).slice(0, 7);
}

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "2027-02" → "fev/2027". */
export function cashMonthLabel(month: string): string {
  return `${MONTHS[Number(month.slice(5)) - 1]}/${month.slice(0, 4)}`;
}

/** "2027-02-09" → "9/fev". */
export function cashDayLabel(day: string): string {
  return `${Number(day.slice(8))}/${MONTHS[Number(day.slice(5, 7)) - 1]}`;
}

/** O dia do mês, ou o último quando o mês é mais curto (31 em fevereiro vira 28). */
export function cashDayInMonth(month: string, dayOfMonth: number): string {
  const [year, number] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return `${month}-${String(Math.min(dayOfMonth, last)).padStart(2, "0")}`;
}

/** Os dias em que um lançamento mensal cai, de `from` (exclusive) a `to` (inclusive). */
export function monthlyOccurrences(
  entry: { dueOn: string; endsOn?: string },
  from: string,
  to: string
): string[] {
  const dayOfMonth = Number(entry.dueOn.slice(8));
  const start = cashMonthOf(entry.dueOn > from ? entry.dueOn : from);
  const days: string[] = [];
  for (let month = start; month <= cashMonthOf(to); month = addCashMonths(month, 1)) {
    const day = cashDayInMonth(month, dayOfMonth);
    if (day < entry.dueOn || day <= from || day > to) continue;
    if (entry.endsOn !== undefined && day > entry.endsOn) break;
    days.push(day);
  }
  return days;
}

/**
 * Divide um valor em parcelas mensais iguais; os centavos que sobram ficam na
 * primeira.
 */
export function splitInstallments(
  totalCents: number,
  count: number,
  firstDueOn: string
): { dueOn: string; amountCents: number }[] {
  const each = Math.floor(totalCents / count);
  return Array.from({ length: count }, (_, index) => ({
    dueOn: cashDayInMonth(
      addCashMonths(cashMonthOf(firstDueOn), index),
      Number(firstDueOn.slice(8))
    ),
    amountCents: index === 0 ? totalCents - each * (count - 1) : each,
  }));
}

export type CashDirection = "in" | "out";

/**
 * Quanto se sabe do valor: `dated` tem data marcada, `estimated` é devido mas a
 * data ou o valor é suposto, `expected` ainda nem foi aprovado (medição futura).
 */
export type CashCertainty = "dated" | "estimated" | "expected";

export type CashDue = {
  direction: CashDirection;
  dueOn: string;
  certainty: CashCertainty;
  /** Dia em que foi pago ou recebido. */
  settledOn?: string;
  /** Pago no dia sem ninguém precisar marcar: folha, impostos, conta mensal. */
  automatic?: boolean;
};

export type CashPlacement =
  | { place: "day"; day: string; late: boolean }
  /** Venceu e não se sabe se foi pago: fica fora da conta até alguém conferir. */
  | { place: "review" }
  /** Já está no saldo informado, ou cai depois da previsão. */
  | { place: "none" };

/**
 * Em que dia o valor pesa no caixa. Conservadora de propósito: conta vencida
 * sai hoje, e recebimento atrasado não entra até ter data nova.
 */
export function placeCashDue(
  due: CashDue,
  { today, balanceDay }: { today: string; balanceDay: string | null }
): CashPlacement {
  const knownThrough = balanceDay ?? addCashDays(today, -1);
  const end = addCashDays(today, CASH_HORIZON_DAYS);
  if (due.settledOn !== undefined || due.automatic) {
    const day = due.settledOn ?? due.dueOn;
    return day <= knownThrough || day > end
      ? { place: "none" }
      : { place: "day", day, late: false };
  }
  if (due.dueOn > end) return { place: "none" };
  if (due.dueOn >= today) return { place: "day", day: due.dueOn, late: false };
  return due.direction === "out" && due.certainty === "dated"
    ? { place: "day", day: today, late: true }
    : { place: "review" };
}

export type CashMovement = {
  day: string;
  direction: CashDirection;
  amountCents: number;
  certainty: CashCertainty;
};

/** `short`: falta mesmo contando as medições previstas. `depends`: só fecha com elas. */
export type CashWeekStatus = "ok" | "depends" | "short";

export type CashWeek = {
  start: string;
  end: string;
  inCents: number;
  outCents: number;
  /** Medições ainda não aprovadas, menos o imposto delas. */
  expectedCents: number;
  /** Saldo no fim da semana, sem e com as medições previstas. */
  closingCents: number;
  closingWithExpectedCents: number;
  /** O pior dia da semana. */
  lowCents: number;
  lowWithExpectedCents: number;
  lowDay: string;
  status: CashWeekStatus;
};

export type CashPoint = { day: string; cents: number; withExpectedCents: number };

/** Último dia (domingo) da semana. */
function weekEnd(day: string): string {
  return addCashDays(day, (7 - new Date(utcOf(day)).getUTCDay()) % 7);
}

/** O saldo de cada dia, de hoje até o fim da previsão, e o resumo por semana. */
export function projectCash(input: {
  today: string;
  /** Saldo informado (zero quando não há: as semanas mostram só o movimento). */
  balanceCents: number;
  minimumCents: number;
  movements: readonly CashMovement[];
}): { openingCents: number; points: CashPoint[]; weeks: CashWeek[] } {
  const { today, minimumCents } = input;
  const end = addCashDays(today, CASH_HORIZON_DAYS);
  const byDay = new Map<string, { inCents: number; outCents: number; expectedCents: number }>();
  let openingCents = input.balanceCents;
  for (const movement of input.movements) {
    const signed = movement.direction === "in" ? movement.amountCents : -movement.amountCents;
    if (movement.day < today) {
      openingCents += signed;
      continue;
    }
    const entry = byDay.get(movement.day) ?? { inCents: 0, outCents: 0, expectedCents: 0 };
    if (movement.certainty === "expected") entry.expectedCents += signed;
    else if (movement.direction === "in") entry.inCents += movement.amountCents;
    else entry.outCents += movement.amountCents;
    byDay.set(movement.day, entry);
  }

  const points: CashPoint[] = [];
  const weeks: CashWeek[] = [];
  let cents = openingCents;
  let withExpectedCents = openingCents;
  let week: CashWeek | undefined;
  for (let day = today; day <= end; day = addCashDays(day, 1)) {
    const moved = byDay.get(day) ?? { inCents: 0, outCents: 0, expectedCents: 0 };
    cents += moved.inCents - moved.outCents;
    withExpectedCents += moved.inCents - moved.outCents + moved.expectedCents;
    points.push({ day, cents, withExpectedCents });
    if (!week || day > week.end) {
      const lastDay = weekEnd(day);
      week = {
        start: day,
        end: lastDay < end ? lastDay : end,
        inCents: 0,
        outCents: 0,
        expectedCents: 0,
        closingCents: cents,
        closingWithExpectedCents: withExpectedCents,
        lowCents: cents,
        lowWithExpectedCents: withExpectedCents,
        lowDay: day,
        status: "ok",
      };
      weeks.push(week);
    }
    week.inCents += moved.inCents;
    week.outCents += moved.outCents;
    week.expectedCents += moved.expectedCents;
    week.closingCents = cents;
    week.closingWithExpectedCents = withExpectedCents;
    if (cents < week.lowCents) {
      week.lowCents = cents;
      week.lowDay = day;
    }
    week.lowWithExpectedCents = Math.min(week.lowWithExpectedCents, withExpectedCents);
    week.status =
      week.lowWithExpectedCents < minimumCents
        ? "short"
        : week.lowCents < minimumCents
          ? "depends"
          : "ok";
  }
  return { openingCents, points, weeks };
}
