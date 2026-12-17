/**
 * Textos da conferência do relógio do REP-P com a Hora Legal Brasileira
 * (`timeClockHoraLegal.status`): o aviso do painel do ponto e a diferença.
 */

export type ServerClockAlertInput = {
  alert: "never" | "over_tolerance" | "failing" | null;
  intervalMinutes: number;
  toleranceMs: number;
  consecutiveFailures: number;
  last: { checkedAt: number } | null;
  lastMeasured: { serverOffsetMs: number | null } | null;
};

/** Sem conferência há mais de 3 intervalos do cron: o cron parou. */
const STALE_INTERVALS = 3;

/** "+0,3 s", "−45 s": servidor menos Hora Legal. */
export function formatServerOffset(ms: number): string {
  const sign = ms < 0 ? "−" : "+";
  const seconds = Math.abs(ms) / 1000;
  const digits = seconds < 10 ? 1 : 0;
  return `${sign}${seconds.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })} s`;
}

/**
 * O aviso para o RH, ou `null` quando está tudo em dia. `never` só vira aviso
 * depois do primeiro intervalo: logo depois do deploy o cron ainda não rodou.
 */
export function serverClockAlert(status: ServerClockAlertInput, now = Date.now()): string | null {
  const tolerance = Math.round(status.toleranceMs / 1000);
  if (status.alert === "over_tolerance") {
    const offset = status.lastMeasured?.serverOffsetMs ?? 0;
    return `O relógio do servidor do ponto está ${formatServerOffset(offset)} da Hora Legal Brasileira, acima do limite de ${tolerance} s da Portaria 671. As marcações continuam valendo; acione o suporte do sistema.`;
  }
  if (status.alert === "failing") {
    return `As últimas ${status.consecutiveFailures} conferências do relógio do servidor com a Hora Legal não conseguiram ler a hora do Observatório Nacional nem do NTP.br. As marcações continuam valendo; acione o suporte se continuar.`;
  }
  if (status.last && now - status.last.checkedAt > STALE_INTERVALS * status.intervalMinutes * 60_000) {
    return "O relógio do servidor do ponto não é conferido com a Hora Legal há mais de 3 horas. Acione o suporte do sistema.";
  }
  return null;
}
