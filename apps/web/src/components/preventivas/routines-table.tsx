import {
  competenceLabel,
  PMOC_FREQUENCY_LABELS,
} from "@rlpapp/shared/manutencao/pmoc";
import { distinctSiteName } from "@rlpapp/shared/manutencao/sites";
import { Link } from "@tanstack/react-router";
import { CircleStop, Pencil } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { visitDayLabel, type RoutineRow } from "@/lib/engenharia/routines";

export function RoutinesTable({
  routines,
  canWrite,
  onEdit,
  onStop,
}: {
  routines: RoutineRow[];
  canWrite: boolean;
  onEdit: (routine: RoutineRow) => void;
  onStop: (routine: RoutineRow) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Cliente</TableHead>
            <TableHead>Frequência</TableHead>
            <TableHead>Técnico</TableHead>
            <TableHead>Última visita</TableHead>
            <TableHead>Próxima visita</TableHead>
            <TableHead>Contrato até</TableHead>
            {canWrite ? <TableHead /> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {routines.map((routine) => (
            <TableRow key={routine._id}>
              <TableCell className="max-w-72">
                <span className="block truncate font-medium">{routine.customerName}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {[distinctSiteName(routine), routine.name, routine.address].filter(Boolean).join(" · ")}
                </span>
                {routine.customerActive ? null : (
                  <Badge variant="muted">Cliente arquivado, rotina parada</Badge>
                )}
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {PMOC_FREQUENCY_LABELS[routine.frequency]}
                <span className="block text-xs text-muted-foreground">dia {routine.visitDay}</span>
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {routine.technicianName ?? <span className="text-amber-700">Sem técnico</span>}
              </TableCell>
              <TableCell className="whitespace-nowrap tabular-nums">
                {routine.lastVisitAt
                  ? new Date(routine.lastVisitAt).toLocaleDateString("pt-BR")
                  : "Nenhuma ainda"}
              </TableCell>
              <TableCell className="whitespace-nowrap tabular-nums">
                {routine.nextVisit === null ? (
                  "–"
                ) : routine.nextOrderId ? (
                  <Link
                    to="/engenharia/ordens-servico/$orderId"
                    params={{ orderId: routine.nextOrderId }}
                    className="font-medium text-primary hover:underline"
                  >
                    {visitDayLabel(routine.nextVisit)}
                  </Link>
                ) : (
                  <span title="A OS é criada no mês anterior ao da visita">
                    {visitDayLabel(routine.nextVisit)}
                  </span>
                )}
              </TableCell>
              <TableCell className="whitespace-nowrap tabular-nums">
                {routine.endCompetence ? competenceLabel(routine.endCompetence) : "Sem prazo"}
              </TableCell>
              {canWrite ? (
                <TableCell className="text-right whitespace-nowrap">
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Editar a rotina de ${routine.customerName}`}
                    onClick={() => onEdit(routine)}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Encerrar a rotina de ${routine.customerName}`}
                    onClick={() => onStop(routine)}
                  >
                    <CircleStop />
                  </Button>
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
