import { useEffect, useState } from "react";

/**
 * O "agora" da tela, em milissegundos, renovado a cada `intervalMs`: é o que
 * envelhece textos como "há 3 min" sem ler o relógio durante a renderização.
 */
export function useNowEvery(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}
