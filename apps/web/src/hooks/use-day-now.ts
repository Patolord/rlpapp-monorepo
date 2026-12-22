import { useState } from "react";

/**
 * Um "agora" que só muda quando o dia vira: argumento estável para as consultas
 * que comparam prazos, que não precisam rodar de novo a cada minuto.
 */
export function useDayNow(dateKey: string): number {
  const [fixed, setFixed] = useState(() => ({ dateKey, now: Date.now() }));
  if (fixed.dateKey === dateKey) return fixed.now;
  const next = { dateKey, now: Date.now() };
  setFixed(next);
  return next.now;
}
