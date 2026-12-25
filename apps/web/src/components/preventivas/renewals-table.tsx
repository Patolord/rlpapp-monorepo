import { competenceLabel } from "@rlpapp/shared/manutencao/pmoc";
import { visitTitle } from "@rlpapp/shared/manutencao/sites";
import { Link } from "@tanstack/react-router";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { MaintenanceAttention } from "@/lib/engenharia/routines";

/** Contratos de preventiva e planos de PMOC que acabaram ou acabam até o mês que vem. */
export function RenewalsTable({
  renewals,
  canWrite,
  onRenew,
}: {
  renewals: MaintenanceAttention["renewals"];
  canWrite: boolean;
  onRenew: (routineId: string) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Cliente</TableHead>
            <TableHead>Tipo</TableHead>
            <TableHead>Último mês</TableHead>
            <TableHead>Situação</TableHead>
            {canWrite ? <TableHead /> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {renewals.map(({ planId, routineId, ...renewal }) => (
            <TableRow key={planId ?? routineId}>
              <TableCell>
                <span className="block font-medium">{visitTitle(renewal)}</span>
                {renewal.name ? (
                  <span className="block text-xs text-muted-foreground">{renewal.name}</span>
                ) : null}
              </TableCell>
              <TableCell>{planId ? "PMOC" : "Preventiva"}</TableCell>
              <TableCell className="tabular-nums">
                {competenceLabel(renewal.endCompetence)}
              </TableCell>
              <TableCell>
                {renewal.expired ? (
                  <Badge variant="danger">Vencido, sem visitas novas</Badge>
                ) : (
                  <Badge variant="warning">Vencendo</Badge>
                )}
              </TableCell>
              {canWrite ? (
                <TableCell className="text-right">
                  {planId ? (
                    <Link
                      to="/engenharia/pmoc/$planId"
                      params={{ planId }}
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                    >
                      Abrir plano
                    </Link>
                  ) : routineId ? (
                    <Button variant="outline" size="sm" onClick={() => onRenew(routineId)}>
                      Renovar
                    </Button>
                  ) : null}
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
