import { useEffect, useMemo, useSyncExternalStore } from "react";

import { loadVisits, subscribeVisits, visitsSnapshot, type ServiceVisit } from "@/lib/service-visits";

/** Visitas deste aparelho, da pessoa que entrou. `undefined` até a primeira leitura. */
export function useServiceVisits(clerkUserId: string | null | undefined): ServiceVisit[] | undefined {
  const visits = useSyncExternalStore(subscribeVisits, visitsSnapshot);
  useEffect(() => {
    loadVisits().catch((error) => console.warn("Visitas não puderam ser lidas", error));
  }, []);
  return useMemo(
    () => visits?.filter((visit) => visit.userId === clerkUserId),
    [visits, clerkUserId]
  );
}

/** Uma visita do aparelho; `null` quando ela não existe mais (já foi enviada). */
export function useServiceVisit(
  clerkUserId: string | null | undefined,
  clientId: string
): ServiceVisit | null | undefined {
  const visits = useServiceVisits(clerkUserId);
  return visits === undefined ? undefined : (visits.find((visit) => visit.clientId === clientId) ?? null);
}
