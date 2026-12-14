import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

import type { LiveFix } from "@/lib/rh/live-location";
import type { LiveStatus } from "@/lib/rh/time-clock";

type LivePerson = FunctionReturnType<typeof api.timeClock.getLiveStatus>["people"][number];

/**
 * O que o mapa usa de cada pessoa do ponto, já com a posição a desenhar
 * (`withLivePositions`): a posição em tempo real de quem compartilha a
 * localização em serviço (`live` preenchido) ou, para os demais, a da última
 * marcação de hoje. Obra e cerca (`projectName`, `locationExact`) são sempre
 * as da última marcação.
 */
export type CrewMember = Pick<
  LivePerson,
  | "userId"
  | "name"
  | "status"
  | "since"
  | "projectId"
  | "projectName"
  | "locationExact"
  | "latitude"
  | "longitude"
> & { live: LiveFix | null };

/** Pessoa em serviço com posição (em tempo real ou da última marcação): entra no mapa. */
export type LocatedCrewMember = CrewMember & { latitude: number; longitude: number };

export type InServiceStatus = Extract<LiveStatus, "on_site" | "lunch" | "away">;

/** Em serviço agora: na obra, em almoço ou saiu e volta. */
export const IN_SERVICE_STATUSES: readonly InServiceStatus[] = ["on_site", "lunch", "away"];

function isInService(status: LiveStatus): status is InServiceStatus {
  return (IN_SERVICE_STATUSES as readonly LiveStatus[]).includes(status);
}

export function isLocated(person: CrewMember): person is LocatedCrewMember {
  return person.latitude !== null && person.longitude !== null;
}

/**
 * Quem está em serviço agora (quem encerrou o dia ou não bateu ponto fica de
 * fora), por status e depois por nome.
 */
export function crewInService<T extends CrewMember>(people: readonly T[]): T[] {
  return people
    .filter((person) => isInService(person.status))
    .sort(
      (a, b) =>
        IN_SERVICE_STATUSES.indexOf(a.status as InServiceStatus) -
          IN_SERVICE_STATUSES.indexOf(b.status as InServiceStatus) ||
        a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" })
    );
}

/** Quantas pessoas em serviço há em cada status. */
export function countByStatus(crew: readonly CrewMember[]): Record<InServiceStatus, number> {
  const counts: Record<InServiceStatus, number> = { on_site: 0, lunch: 0, away: 0 };
  for (const person of crew) {
    if (isInService(person.status)) counts[person.status] += 1;
  }
  return counts;
}

/** Pessoas em serviço agrupadas pela obra da última marcação (sem obra ficam de fora). */
export function crewByObra<T extends CrewMember>(crew: readonly T[]): Map<string, T[]> {
  const byObra = new Map<string, T[]>();
  for (const person of crew) {
    if (person.projectId === null) continue;
    const list = byObra.get(person.projectId);
    if (list) list.push(person);
    else byObra.set(person.projectId, [person]);
  }
  return byObra;
}
