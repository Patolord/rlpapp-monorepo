import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

import { matchesSearch } from "@/lib/engenharia/service-orders";

export type RoutineRow = FunctionReturnType<typeof api.maintenanceRoutines.list>[number];
export type MaintenanceAttention = FunctionReturnType<typeof api.maintenanceRoutines.attention>;

/** Abas da tela de preventivas, como aparecem em `?fila=`. */
export const ROUTINE_VIEWS = ["rotinas", "atrasadas", "sem-tecnico", "renovar"] as const;
export type RoutineView = (typeof ROUTINE_VIEWS)[number];

export function parseRoutineView(value: unknown): RoutineView | undefined {
  return ROUTINE_VIEWS.find((view) => view === value);
}

/** "seg., 25/01" a partir de "2027-01-25", sem passar pelo fuso. */
export function visitDayLabel(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("pt-BR", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
  });
}

export function searchRoutines(routines: RoutineRow[], term: string): RoutineRow[] {
  return routines.filter((routine) =>
    matchesSearch(
      [
        routine.customerName,
        routine.siteName,
        routine.name,
        routine.address,
        routine.technicianName,
      ],
      term
    )
  );
}
