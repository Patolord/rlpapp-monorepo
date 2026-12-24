import { api } from "@rlpapp/backend/convex/_generated/api";
import { useQuery } from "convex/react";
import { useEffect, useState } from "react";

import { useDayNow } from "@/hooks/use-day-now";
import { todayDateKey } from "@/lib/rh/time-clock";

/** Acima disto o setTimeout dispara na hora; a espera recomeça do novo corte. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/**
 * O `now` das consultas de preço. Cada valor novo baixa a resposta inteira de
 * novo, então ele só anda quando pode mudar algo: na virada do dia e quando
 * chega a hora de um preço posterior ao corte (`priceEvents.nextAt`), o que
 * inclui na hora o que alguém acabou de lançar.
 */
export function usePriceCutoff(now: number): number {
  const day = useDayNow(todayDateKey(new Date(now)));
  const [reached, setReached] = useState(0);
  const cutoff = Math.max(day, reached);
  const next = useQuery(api.priceEvents.nextAt, { after: cutoff });
  useEffect(() => {
    if (next == null) return;
    const wait = Math.min(Math.max(next - Date.now(), 0), MAX_TIMEOUT_MS);
    const timer = window.setTimeout(() => setReached(Date.now()), wait);
    return () => window.clearTimeout(timer);
  }, [next, cutoff]);
  return cutoff;
}
