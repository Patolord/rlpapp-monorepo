import { api } from "@rlpapp/backend/convex/_generated/api";
import { useMutation } from "convex/react";
import { useCallback, useEffect, useState } from "react";

import {
  elapsedNow,
  getServerClockState,
  loadSavedClockSample,
  recordServerTime,
  serverNow,
  subscribeServerClock,
  type ServerClockState,
} from "@/lib/server-clock";

/** Com a tela aberta e internet, a diferença é medida de novo a cada 5 min. */
const RESYNC_MS = 5 * 60_000;

/**
 * Relógio da tela de marcação: a hora do servidor (relógio do aparelho
 * corrigido pela última medição), atualizada a cada segundo, e o estado da
 * medição para avisar quando ela não foi confirmada nesta abertura do app.
 */
export function useServerClock(online: boolean): ServerClockState & { now: number } {
  const fetchServerTime = useMutation(api.timeClockPunch.serverTime);
  const [state, setState] = useState(getServerClockState);
  const [now, setNow] = useState(() => serverNow());

  useEffect(() => {
    const update = () => {
      setState(getServerClockState());
      setNow(serverNow());
    };
    const unsubscribe = subscribeServerClock(update);
    void loadSavedClockSample();
    const timer = setInterval(() => setNow(serverNow()), 1000);
    return () => {
      unsubscribe();
      clearInterval(timer);
    };
  }, []);

  const sync = useCallback(async () => {
    const sentAt = Date.now();
    const sentElapsedMs = elapsedNow();
    try {
      const serverAt = await fetchServerTime({});
      recordServerTime({
        sentAt,
        sentElapsedMs,
        receivedAt: Date.now(),
        receivedElapsedMs: elapsedNow(),
        serverAt,
      });
    } catch {
      // Sem resposta: fica a medição anterior (ou o relógio do aparelho).
    }
  }, [fetchServerTime]);

  useEffect(() => {
    if (!online) return;
    void sync();
    const timer = setInterval(() => void sync(), RESYNC_MS);
    return () => clearInterval(timer);
  }, [online, sync]);

  return { ...state, now };
}
