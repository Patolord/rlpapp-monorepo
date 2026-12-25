import type { api } from "@rlpapp/backend/convex/_generated/api";
import { orderRoute } from "@rlpapp/shared/manutencao/route";
import type { FunctionReturnType } from "convex/server";

export type DayStop = FunctionReturnType<typeof api.visitRoutes.day>[number];

export type TechnicianRoute = {
  technicianId: DayStop["technicianId"];
  name: string;
  color: string;
  stops: DayStop[];
};

const ROUTE_COLORS = ["#2563eb", "#c2410c", "#15803d", "#7e22ce", "#be123c", "#0e7490", "#a16207"];
const NO_TECHNICIAN_COLOR = "#64748b";

/** O dia `offset` dias depois de `now`, no fuso de quem olha: [from, to). */
export function dayRange(now: number, offset: number): { from: number; to: number } {
  const date = new Date(now);
  const midnight = (days: number) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime();
  return { from: midnight(offset), to: midnight(offset + 1) };
}

/** O dia de um técnico: o que ele já fez, na ordem em que fez, e o resto a partir dali. */
function dayOrder(stops: DayStop[], now: number): DayStop[] {
  const visited = stops
    .filter((stop) => stop.status !== "scheduled")
    .sort((a, b) => a.date - b.date);
  const left = stops.filter((stop) => stop.status === "scheduled");
  const from = visited.filter((stop) => stop.position).at(-1)?.position ?? null;
  return [...visited, ...orderRoute(left, { from, now })];
}

/** Uma rota por técnico, em ordem de nome; as visitas sem técnico vêm no fim. `now` diz o que ainda cabe antes de uma hora combinada. */
export function technicianRoutes(stops: readonly DayStop[], now: number): TechnicianRoute[] {
  const groups = new Map<DayStop["technicianId"], DayStop[]>();
  for (const stop of stops) {
    groups.set(stop.technicianId, [...(groups.get(stop.technicianId) ?? []), stop]);
  }
  return [...groups]
    .map(([technicianId, group]) => ({
      technicianId,
      name: group[0].technicianName ?? "Sem técnico",
      stops: dayOrder(group, now),
    }))
    .sort((a, b) =>
      a.technicianId && b.technicianId
        ? a.name.localeCompare(b.name, "pt-BR")
        : Number(b.technicianId !== null) - Number(a.technicianId !== null)
    )
    .map((route, index) => ({
      ...route,
      color: route.technicianId
        ? ROUTE_COLORS[index % ROUTE_COLORS.length]
        : NO_TECHNICIAN_COLOR,
    }));
}
