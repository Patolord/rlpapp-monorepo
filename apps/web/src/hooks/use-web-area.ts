import type { ScreenUser } from "@rlpapp/shared/auth/screens";
import { useRouterState } from "@tanstack/react-router";
import { useEffect, useSyncExternalStore } from "react";

import { resolveWebArea, webAreasFor, type WebArea } from "@/lib/web-areas";

const STORAGE_KEY = "rlp-web-area";

// Só esta aba muda o valor, e sempre para a área que ela já está mostrando: não
// há o que avisar.
const subscribe = () => () => {};

function recallArea(userId: string | undefined): string | null {
  if (!userId) return null;
  try {
    return localStorage.getItem(`${STORAGE_KEY}:${userId}`);
  } catch {
    return null;
  }
}

/** Área do web em que a pessoa está e as que ela pode usar; `null` enquanto carrega. */
export function useWebArea(
  user: (ScreenUser & { _id: string }) | null | undefined
): { area: WebArea; areas: WebArea[] } | null {
  const path = useRouterState({ select: (state) => state.location.pathname });
  const userId = user?._id;
  const remembered = useSyncExternalStore(
    subscribe,
    () => recallArea(userId),
    () => null
  );
  const area = user ? resolveWebArea(user, path, remembered) : null;

  useEffect(() => {
    if (!userId || !area) return;
    try {
      localStorage.setItem(`${STORAGE_KEY}:${userId}`, area);
    } catch {
      // Sem armazenamento, a área volta à inicial a cada visita.
    }
  }, [userId, area]);

  return user && area ? { area, areas: webAreasFor(user) } : null;
}
