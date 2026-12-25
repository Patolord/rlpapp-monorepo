import { api } from "@rlpapp/backend/convex/_generated/api";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { useMutation } from "convex/react";
import { CalendarClock, CircleCheck, Plus, Search } from "lucide-react";
import { useState } from "react";

import { ServiceOrdersTable } from "@/components/ordens-servico/service-orders-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCan } from "@/hooks/use-can";
import { usePackedQuery } from "@/hooks/use-packed-query";
import { searchRoutines, type RoutineRow, type RoutineView } from "@/lib/engenharia/routines";
import { runWithToast } from "@/lib/errors";
import { cn } from "@/lib/utils";

import { RenewalsTable } from "./renewals-table";
import { RoutineFormDialog } from "./routine-form-dialog";
import { RoutinesTable } from "./routines-table";

const NOTHING_TO_SOLVE: Record<Exclude<RoutineView, "rotinas">, string> = {
  atrasadas: "Nenhuma visita atrasada",
  "sem-tecnico": "Toda visita dos próximos 14 dias tem técnico",
  renovar: "Nenhum contrato vence até o mês que vem",
};

/** Rotinas de preventiva e o que precisa de alguém: atrasos, falta de técnico e renovações. */
export function RoutinesPage({
  view,
  onViewChange,
}: {
  view: RoutineView;
  onViewChange: (view: RoutineView) => void;
}) {
  const routines = usePackedQuery(api.maintenanceRoutines.list, {});
  const attention = usePackedQuery(api.maintenanceRoutines.attention, {});
  const close = useMutation(api.maintenanceRoutines.close);
  const canWrite = useCan("ordens.write");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<RoutineRow | "new" | null>(null);

  if (routines === undefined || attention === undefined) return <LoadingState />;

  const tabs: Array<{ value: RoutineView; label: string; count: number }> = [
    { value: "rotinas", label: "Rotinas", count: routines.length },
    { value: "atrasadas", label: "Atrasadas", count: attention.late.length },
    { value: "sem-tecnico", label: "Sem técnico", count: attention.unassigned.length },
    { value: "renovar", label: "A renovar", count: attention.renewals.length },
  ];
  const shown = searchRoutines(routines, search);

  function handleStop(routine: RoutineRow) {
    if (
      !window.confirm(
        `Encerrar a rotina de ${routine.customerName}? As visitas que ainda não começaram são canceladas.`
      )
    ) {
      return;
    }
    void runWithToast(
      () => close({ routineId: routine._id }),
      "Rotina encerrada",
      "Não foi possível encerrar a rotina"
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Preventivas</h1>
          <p className="text-sm text-muted-foreground">
            A visita de cada cliente entra sozinha na agenda do técnico, deste mês e do próximo.
          </p>
        </div>
        {canWrite ? (
          <Button onClick={() => setEditing("new")}>
            <Plus />
            Nova rotina
          </Button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Ver">
          {tabs.map((tab) => (
            <button
              key={tab.value}
              type="button"
              aria-pressed={view === tab.value}
              onClick={() => onViewChange(tab.value)}
              className={cn(
                "inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                view === tab.value
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-card hover:bg-muted"
              )}
            >
              {tab.label}
              <span
                className={cn(
                  "rounded-full px-1.5 text-xs tabular-nums",
                  view === tab.value ? "bg-primary-foreground/20" : "bg-muted",
                  view !== tab.value &&
                    tab.value !== "rotinas" &&
                    tab.count > 0 &&
                    "text-destructive"
                )}
              >
                {tab.count}
              </span>
            </button>
          ))}
        </div>
        {view === "rotinas" && routines.length > 0 ? (
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar cliente, endereço ou técnico"
              aria-label="Buscar rotina"
              className="pl-8"
            />
          </div>
        ) : null}
      </div>

      {view === "rotinas" ? (
        shown.length > 0 ? (
          <RoutinesTable
            routines={shown}
            canWrite={canWrite}
            onEdit={setEditing}
            onStop={handleStop}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <EmptyState
              icon={<CalendarClock />}
              title={routines.length > 0 ? "Nenhuma rotina com essa busca" : "Nenhuma rotina ainda"}
              description={
                routines.length > 0
                  ? "Tente outro nome, endereço ou técnico."
                  : "Marque os clientes que recebem preventiva e o app agenda as visitas de todos de uma vez."
              }
            />
          </div>
        )
      ) : tabs.find((tab) => tab.value === view)?.count === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState icon={<CircleCheck />} title={NOTHING_TO_SOLVE[view]} />
        </div>
      ) : view === "renovar" ? (
        <RenewalsTable
          renewals={attention.renewals}
          canWrite={canWrite}
          onRenew={(routineId) =>
            setEditing(routines.find((routine) => routine._id === routineId) ?? null)
          }
        />
      ) : (
        <ServiceOrdersTable orders={view === "atrasadas" ? attention.late : attention.unassigned} />
      )}

      {editing ? (
        <RoutineFormDialog
          routine={editing === "new" ? undefined : editing}
          withRoutine={new Set(routines.map((routine) => routine.customerId))}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
