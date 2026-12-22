import { api } from "@rlpapp/backend/convex/_generated/api";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useMemo } from "react";

import { useCan } from "./use-can";

export type PersonInService = FunctionReturnType<typeof api.timeClock.listInService>[number];

/** Pessoas em serviço agora, por usuário; `null` para quem não as vê (e enquanto carrega). */
export type CrewInService = ReadonlyMap<string, PersonInService> | null;

/** Quem está em serviço agora pelo ponto e em qual obra. */
export function useCrewInService(today: string): CrewInService {
  const canSeeCrew = useCan("obras.em_servico");
  const people = useQuery(api.timeClock.listInService, canSeeCrew ? { date: today } : "skip");
  return useMemo(
    () => (people ? new Map(people.map((person) => [person.userId, person])) : null),
    [people]
  );
}
