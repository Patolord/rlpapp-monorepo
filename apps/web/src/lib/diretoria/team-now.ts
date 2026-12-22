import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

import type { LiveStatus } from "@/lib/rh/time-clock";

export type TeamPerson = FunctionReturnType<typeof api.timeClock.getLiveStatus>["people"][number];

export type TeamGroup = {
  key: string;
  title: string;
  /** Obra da última marcação, para focar no mapa; `null` nos demais grupos. */
  projectId: string | null;
  people: TeamPerson[];
};

/** Ordem da barra e da legenda: de quem está trabalhando a quem não apareceu. */
export const TEAM_STATUS_ORDER: readonly LiveStatus[] = [
  "on_site",
  "lunch",
  "away",
  "left",
  "absent",
];

function byStatusThenName(a: TeamPerson, b: TeamPerson): number {
  return (
    TEAM_STATUS_ORDER.indexOf(a.status) - TEAM_STATUS_ORDER.indexOf(b.status) ||
    a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" })
  );
}

/**
 * Onde está cada pessoa do ponto agora: primeiro as obras, da mais cheia para a
 * mais vazia; depois quem está em serviço longe de uma obra, quem já encerrou e
 * quem ainda não bateu ponto.
 */
export function groupTeam(people: readonly TeamPerson[]): TeamGroup[] {
  const obras = new Map<string, TeamGroup>();
  const elsewhere: TeamPerson[] = [];
  const left: TeamPerson[] = [];
  const absent: TeamPerson[] = [];
  for (const person of [...people].sort(byStatusThenName)) {
    if (person.status === "absent") absent.push(person);
    else if (person.status === "left") left.push(person);
    else if (person.projectId === null) elsewhere.push(person);
    else {
      const group = obras.get(person.projectId);
      if (group) group.people.push(person);
      else {
        obras.set(person.projectId, {
          key: person.projectId,
          title: person.projectName ?? "Obra",
          projectId: person.projectId,
          people: [person],
        });
      }
    }
  }
  const rest = [
    { key: "elsewhere", title: "Fora de uma obra", people: elsewhere },
    { key: "absent", title: "Ainda não bateram ponto", people: absent },
    { key: "left", title: "Já encerraram o dia", people: left },
  ];
  return [
    ...[...obras.values()].sort(
      (a, b) => b.people.length - a.people.length || a.title.localeCompare(b.title, "pt-BR")
    ),
    ...rest.filter((group) => group.people.length > 0).map((group) => ({ ...group, projectId: null })),
  ];
}
