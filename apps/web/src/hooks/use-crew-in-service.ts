import { api } from "@rlpapp/backend/convex/_generated/api";
import { useQuery } from "convex/react";
import { useMemo } from "react";

import type { TeamPerson } from "@/lib/diretoria/team-now";
import { crewInService } from "@/lib/mapa/crew";

import { useCan } from "./use-can";

/** Pessoas em serviço agora, por usuário; `null` para quem não vê o ponto. */
export type CrewInService = ReadonlyMap<string, TeamPerson> | null;

/**
 * Quem está em serviço agora pelo ponto, por usuário; `null` para quem não vê o
 * ponto da equipe (e enquanto carrega).
 */
export function useCrewInService(today: string): CrewInService {
  const canSeeCrew = useCan("rh.ponto.read");
  const live = useQuery(api.timeClock.getLiveStatus, canSeeCrew ? { date: today } : "skip");
  return useMemo(
    () =>
      live
        ? new Map(
            crewInService(live.people.map((person) => ({ ...person, live: null }))).map((person) => [
              person.userId,
              person,
            ])
          )
        : null,
    [live]
  );
}
