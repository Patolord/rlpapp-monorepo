import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

import { civilDateToInput } from "@/lib/civil-date";

import type { ServiceOrderRow } from "./service-orders";

export type ObraListItem = FunctionReturnType<typeof api.projects.list>[number];
export type ProjectTeams = FunctionReturnType<typeof api.projects.listTeams>;
export type TeamMember = ProjectTeams["unassigned"][number];
export type RecentStage = FunctionReturnType<
  typeof api.fieldServices.listRecentStages
>["stages"][number];

const DAY_MS = 24 * 60 * 60 * 1000;

/** Etapas recentes que a tela inicial e a de Equipes olham para trás. */
export const RECENT_STAGES_MS = 7 * DAY_MS;

export type ObraRow = {
  obra: ObraListItem;
  /** Equipamentos instalados, em %; `null` sem equipamento planejado. */
  percent: number | null;
  /** Dias até a entrega (negativo: atrasada); `null` sem prazo. */
  daysLeft: number | null;
  late: boolean;
  team: TeamMember[];
};

/** Obras em andamento, as de prazo mais apertado primeiro e as sem prazo no fim. */
export function obraRows(
  obras: readonly ObraListItem[],
  teams: ProjectTeams | undefined,
  /** Hoje em Brasília, "AAAA-MM-DD". */
  today: string
): ObraRow[] {
  const teamByObra = new Map(
    (teams?.projects ?? []).map((row) => [row.projectId, row.technicians])
  );
  return obras
    .filter((obra) => obra.status !== "completed")
    .map((obra) => {
      const percent =
        obra.totalItems === 0 ? null : Math.round((obra.installedItems / obra.totalItems) * 100);
      const daysLeft =
        obra.endDate === null
          ? null
          : Math.round((Date.parse(civilDateToInput(obra.endDate)) - Date.parse(today)) / DAY_MS);
      return {
        obra,
        percent,
        daysLeft,
        late: daysLeft !== null && daysLeft < 0 && percent !== 100,
        team: teamByObra.get(obra._id) ?? [],
      };
    })
    .sort(
      (a, b) =>
        Number(b.late) - Number(a.late) ||
        (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) ||
        a.obra.name.localeCompare(b.obra.name, "pt-BR")
    );
}

/** "Em 12 dias", "Amanhã", "Atrasada 3 dias". */
export function deadlineLabel(row: Pick<ObraRow, "daysLeft" | "late">): string {
  const { daysLeft } = row;
  if (daysLeft === null) return "Sem prazo";
  if (row.late) {
    const days = -daysLeft;
    return `Atrasada ${days} ${days === 1 ? "dia" : "dias"}`;
  }
  if (daysLeft < 0) return "Prazo encerrado";
  if (daysLeft === 0) return "Entrega hoje";
  if (daysLeft === 1) return "Amanhã";
  return `Em ${daysLeft} dias`;
}

export type TechnicianVisits = {
  /** `null`: visitas sem técnico. */
  technicianId: string | null;
  name: string;
  visits: ServiceOrderRow[];
};

/** Visitas do dia por técnico, na ordem do horário; as sem técnico vêm primeiro. */
export function visitsByTechnician(orders: readonly ServiceOrderRow[]): TechnicianVisits[] {
  const groups = new Map<string | null, TechnicianVisits>();
  for (const order of [...orders].sort((a, b) => a.date - b.date)) {
    if (order.status === "canceled") continue;
    const group = groups.get(order.technicianId);
    if (group) group.visits.push(order);
    else {
      groups.set(order.technicianId, {
        technicianId: order.technicianId,
        name: order.technicianName ?? "Sem técnico",
        visits: [order],
      });
    }
  }
  return [...groups.values()].sort(
    (a, b) =>
      Number(a.technicianId !== null) - Number(b.technicianId !== null) ||
      a.name.localeCompare(b.name, "pt-BR")
  );
}
