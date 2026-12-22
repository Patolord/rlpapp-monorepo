/** Datas e horas civis em Brasília (sem horário de verão: -3h fixas). */

export const BRT_OFFSET_MS = -3 * 60 * 60 * 1000;

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "AAAA-MM-DD" de um dia que existe. */
export function isDateKey(value: string): boolean {
  if (!DATE_KEY_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Converte um instante (ms UTC) para a data civil em Brasília. */
export function toBrtDateKey(ms: number): string {
  const wall = new Date(ms + BRT_OFFSET_MS);
  return `${wall.getUTCFullYear()}-${pad2(wall.getUTCMonth() + 1)}-${pad2(wall.getUTCDate())}`;
}

/** Converte um instante (ms UTC) para "HH:MM" em Brasília. */
export function toBrtTimeLabel(ms: number): string {
  const wall = new Date(ms + BRT_OFFSET_MS);
  return `${pad2(wall.getUTCHours())}:${pad2(wall.getUTCMinutes())}`;
}
