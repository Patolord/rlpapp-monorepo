/**
 * Ponto: regras do horário esquecido (o horário que a pessoa informa no app
 * por não ter marcado). Valem no app, no painel do RH e no servidor.
 *
 * - Sempre com justificativa, que o RH lê antes de aprovar.
 * - Só até alguns dias atrás (prazo definido pelo RH em Configurações, de
 *   `MISSED_REQUEST_MAX_AGE_DAYS_MIN` a `MISSED_REQUEST_MAX_AGE_DAYS_MAX`).
 *   Depois disso, só o RH inclui o horário.
 * - O painel do RH conta os esquecimentos de cada pessoa no mês e destaca
 *   quem chega a `MISSED_MONTHLY_ALERT`.
 */

export const MISSED_REQUEST_MAX_AGE_DAYS_MIN = 3;
export const MISSED_REQUEST_MAX_AGE_DAYS_MAX = 7;
export const MISSED_REQUEST_MAX_AGE_DAYS_DEFAULT = 5;

/** Tamanho máximo da justificativa. */
export const MISSED_REASON_MAX_LENGTH = 500;

/** Esquecimentos no mês a partir dos quais o RH vê o alerta. */
export const MISSED_MONTHLY_ALERT = 3;

function shiftDateKey(date: string, days: number): string {
  const base = new Date(`${date}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

/** Dia mais antigo ("YYYY-MM-DD") em que a pessoa ainda informa um horário. */
export function oldestMissedRequestDate(today: string, maxAgeDays: number): string {
  return shiftDateKey(today, -maxAgeDays);
}

/**
 * Se a pessoa ainda pode informar um horário esquecido de `date`: de hoje até
 * `maxAgeDays` dias atrás (com 5, hoje é dia 10 e vale do dia 5 em diante).
 */
export function canRequestMissed(date: string, today: string, maxAgeDays: number): boolean {
  return date <= today && date >= oldestMissedRequestDate(today, maxAgeDays);
}

/** Mensagem de erro do prazo, ou `null` quando ele é válido. */
export function missedRequestMaxAgeError(days: number): string | null {
  if (
    !Number.isInteger(days) ||
    days < MISSED_REQUEST_MAX_AGE_DAYS_MIN ||
    days > MISSED_REQUEST_MAX_AGE_DAYS_MAX
  ) {
    return `Prazo do horário esquecido inválido (${MISSED_REQUEST_MAX_AGE_DAYS_MIN} a ${MISSED_REQUEST_MAX_AGE_DAYS_MAX} dias)`;
  }
  return null;
}
