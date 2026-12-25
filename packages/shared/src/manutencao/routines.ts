/**
 * Agenda da manutenção que se repete (rotinas de preventiva e planos de PMOC):
 * em que meses há visita, em que dia ela cai e como espalhar várias no mês.
 */
import { addMonths, competencesBetween, PMOC_FREQUENCY_MONTHS, type PmocFrequency } from "./pmoc";

/** Dias que existem em todos os meses. */
export const LAST_VISIT_DAY = 28;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Feriados nacionais de data fixa (mês-dia). */
const FIXED_HOLIDAYS = new Set(["01-01", "04-21", "05-01", "09-07", "10-12", "11-02", "11-15", "11-20", "12-25"]);

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** Sexta-feira Santa: dois dias antes da Páscoa (algoritmo gregoriano anônimo). */
function goodFriday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor((b * 8 + 13) / 25);
  const h = (19 * a + b - Math.floor(b / 4) - d + 15) % 30;
  const m = Math.floor((a + 11 * h) / 319);
  const l = (2 * (b % 4) + 2 * Math.floor(c / 4) - (c % 4) - h + m + 32) % 7;
  const month = Math.floor((h - m + l + 90) / 25);
  const day = (h - m + l + month + 19) % 32;
  return isoDay(new Date(Date.UTC(year, month - 1, day - 2)));
}

/** Segunda a sexta, fora os feriados nacionais. Recebe "2027-01-25". */
export function isBusinessDay(date: string): boolean {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  return !FIXED_HOLIDAYS.has(date.slice(5)) && date !== goodFriday(Number(date.slice(0, 4)));
}

/**
 * Data da visita de um mês: o dia combinado ou, se cair em fim de semana ou
 * feriado, o próximo dia útil. Não passa para o mês seguinte: aí volta para o
 * dia útil anterior.
 */
export function visitDate(competence: string, visitDay: number): string {
  const agreed = Date.parse(`${competence}-${String(visitDay).padStart(2, "0")}T00:00:00Z`);
  for (const step of [1, -1]) {
    for (let day = agreed; ; day += step * DAY_MS) {
      const date = isoDay(new Date(day));
      if (date.slice(0, 7) !== competence) break;
      if (isBusinessDay(date)) return date;
    }
  }
  return isoDay(new Date(agreed));
}

export type RoutineTerm = {
  frequency: PmocFrequency;
  startCompetence: string;
  /** Ausente: sem prazo para acabar. */
  endCompetence?: string | null;
};

/** A rotina tem visita neste mês? O intervalo conta do primeiro mês. */
export function routineDue(routine: RoutineTerm, competence: string): boolean {
  if (competence < routine.startCompetence) return false;
  if (routine.endCompetence && competence > routine.endCompetence) return false;
  const elapsed = competencesBetween(routine.startCompetence, competence).length - 1;
  return elapsed % PMOC_FREQUENCY_MONTHS[routine.frequency] === 0;
}

/** Data da próxima visita a partir de hoje ("2027-01-25"); `null` se a rotina acaba antes. */
export function nextRoutineDate(routine: RoutineTerm & { visitDay: number }, today: string): string | null {
  const current = today.slice(0, 7);
  const from = current > routine.startCompetence ? current : routine.startCompetence;
  // O maior intervalo é de 12 meses, e a deste mês pode já ter passado.
  for (let ahead = 0; ahead <= 12; ahead += 1) {
    const competence = addMonths(from, ahead);
    if (!routineDue(routine, competence)) continue;
    const date = visitDate(competence, routine.visitDay);
    if (date >= today) return date;
  }
  return null;
}

/** Clientes vizinhos ficam juntos: pelo CEP e, sem ele, pelo texto do endereço. */
export function byNeighborhood(a: string | null | undefined, b: string | null | undefined): number {
  const key = (address: string | null | undefined) => {
    const cep = /\b(\d{5})-?(\d{3})\b/.exec(address ?? "");
    if (cep) return `0${cep[1]}${cep[2]}`;
    return address ? `1${address.trim().toLowerCase()}` : "2";
  };
  return key(a).localeCompare(key(b), "pt-BR");
}

/**
 * Escolhe o dia de `count` visitas novas, em ordem, enchendo os dias úteis do
 * mês por igual. `busyDays` são os dias das visitas que o técnico já tem.
 */
export function spreadVisitDays(competence: string, busyDays: readonly number[], count: number): number[] {
  const load = new Map<number, number>();
  for (let day = 1; day <= LAST_VISIT_DAY; day += 1) {
    if (isBusinessDay(`${competence}-${String(day).padStart(2, "0")}`)) load.set(day, 0);
  }
  for (const busy of busyDays) {
    const day = Number(visitDate(competence, busy).slice(8));
    load.set(day, (load.get(day) ?? 0) + 1);
  }
  const perDay = Math.ceil((busyDays.length + count) / load.size);
  const days: number[] = [];
  for (const [day, busy] of [...load].sort(([a], [b]) => a - b)) {
    for (let free = perDay - busy; free > 0 && days.length < count; free -= 1) days.push(day);
  }
  return days;
}
