// Datas sem hora (emissão de nota, vencimento, startup) seguem a convenção da
// API (docs/API.md): o meio-dia UTC do dia, que cai no mesmo dia em qualquer
// fuso do Brasil. Ler em UTC também acerta o dia dos lançamentos antigos,
// gravados à meia-noite local.

/** Timestamp (ms) → yyyy-mm-dd de um input date; vazio quando não há data. */
export function civilDateToInput(ts?: number | null): string {
  if (!ts) return "";
  const date = new Date(ts);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : "";
}

/** yyyy-mm-dd de um input date → meio-dia UTC desse dia, ou `null` se vazio ou inválido. */
export function civilDateFromInput(value: string): number | null {
  if (!value) return null;
  const ms = new Date(`${value}T12:00:00Z`).getTime();
  return Number.isFinite(ms) ? ms : null;
}
