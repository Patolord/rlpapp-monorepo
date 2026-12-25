const DAY_MS = 86_400_000;

/** "Sem resposta há 5 dias". */
export function quietLabel(since: number, now: number): string {
  const days = Math.floor((now - since) / DAY_MS);
  return days < 1 ? "Sem resposta hoje" : `Sem resposta há ${days} ${days === 1 ? "dia" : "dias"}`;
}
