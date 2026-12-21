// Datas no formato do WhatsApp Web, no fuso de quem está vendo a tela.

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(ts: number) {
  const date = new Date(ts);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Dias de calendário entre `ts` e `now` (0 = hoje, 1 = ontem). */
function daysAgo(ts: number, now: number) {
  return Math.round((startOfDay(now) - startOfDay(ts)) / DAY_MS);
}

export function clockTime(ts: number) {
  return new Date(ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function weekday(ts: number) {
  return new Date(ts).toLocaleDateString("pt-BR", { weekday: "long" });
}

function shortDate(ts: number) {
  return new Date(ts).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

/** Horário na lista de conversas: "14:32", "Ontem", "segunda-feira" ou "12/12/2026". */
export function listTimeLabel(ts: number, now: number = Date.now()) {
  const days = daysAgo(ts, now);
  if (days <= 0) return clockTime(ts);
  if (days === 1) return "Ontem";
  if (days < 7) return weekday(ts);
  return shortDate(ts);
}

/** Separador de dia no histórico: "Hoje", "Ontem", "segunda-feira" ou "12/12/2026". */
export function dayLabel(ts: number, now: number = Date.now()) {
  const days = daysAgo(ts, now);
  if (days <= 0) return "Hoje";
  if (days === 1) return "Ontem";
  if (days < 7) return weekday(ts);
  return shortDate(ts);
}

export function sameDay(a: number, b: number) {
  return startOfDay(a) === startOfDay(b);
}

/** Iniciais para o avatar: "Carlos Mendes" → "CM"; telefone ou vazio → "". */
export function initials(name: string | null) {
  const words = (name ?? "")
    .split(/\s+/)
    .filter((word) => /^\p{L}/u.test(word));
  if (words.length === 0) return "";
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}
