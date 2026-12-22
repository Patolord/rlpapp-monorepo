const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function span(ms: number): string {
  if (ms < HOUR) return `${Math.max(1, Math.floor(ms / MINUTE))} min`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h`;
  const days = Math.floor(ms / DAY);
  return days === 1 ? "1 dia" : `${days} dias`;
}

/** Quanto falta para o prazo, ou há quanto tempo ele passou. */
export function dueLabel(dueAt: number, now: number): string {
  return dueAt > now ? `Vence em ${span(dueAt - now)}` : `Venceu há ${span(now - dueAt)}`;
}

/** Prazo sugerido: o próximo dia útil, às 17h, no fuso de quem abre. */
export function suggestedDueAt(now: number): number {
  const date = new Date(now);
  date.setHours(17, 0, 0, 0);
  do date.setDate(date.getDate() + 1);
  while (date.getDay() === 0 || date.getDay() === 6);
  return date.getTime();
}
