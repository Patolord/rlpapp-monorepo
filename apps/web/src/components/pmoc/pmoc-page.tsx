import { api } from "@rlpapp/backend/convex/_generated/api";
import { addMonths, competenceLabel } from "@rlpapp/shared/manutencao/pmoc";
import { distinctSiteName } from "@rlpapp/shared/manutencao/sites";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ClipboardCheck, Plus } from "lucide-react";
import { useState } from "react";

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
import { useCan } from "@/hooks/use-can";
import { currentCompetence } from "@/lib/engenharia/pmoc";

import { PlanFormDialog } from "./plan-form-dialog";

type PlanRow = FunctionReturnType<typeof api.maintenancePlans.list>[number];

/** Situação do plano hoje: encerrado, vencido, perto de vencer ou em vigor. */
export function PlanStatusBadge({ plan }: { plan: Pick<PlanRow, "active" | "endCompetence"> }) {
  const current = currentCompetence();
  if (!plan.active) return <Badge variant="muted">Encerrado</Badge>;
  if (plan.endCompetence < current) return <Badge variant="danger">Vencido</Badge>;
  if (plan.endCompetence <= addMonths(current, 1)) {
    return <Badge variant="warning">Vence em {competenceLabel(plan.endCompetence)}</Badge>;
  }
  return <Badge variant="success">Em vigor</Badge>;
}

export function PmocPage() {
  const plans = useQuery(api.maintenancePlans.list, {});
  const canWrite = useCan("ordens.write");
  const [creating, setCreating] = useState(false);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">PMOC</h1>
          <p className="text-sm text-muted-foreground">
            Planos de manutenção por cliente. A visita de cada mês entra sozinha nas ordens de
            serviço.
          </p>
        </div>
        {canWrite ? (
          <Button onClick={() => setCreating(true)}>
            <Plus />
            Novo plano
          </Button>
        ) : null}
      </div>

      {plans === undefined ? (
        <LoadingState />
      ) : plans.length === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={<ClipboardCheck />}
            title="Nenhum plano de PMOC"
            description="Cadastre o cliente, a vigência e o responsável técnico; depois, os equipamentos."
          />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cliente</TableHead>
                <TableHead>Vigência</TableHead>
                <TableHead>Visita</TableHead>
                <TableHead>Técnico</TableHead>
                <TableHead className="text-right">Equipamentos</TableHead>
                <TableHead>Situação</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {plans.map((plan) => (
                <TableRow key={plan._id}>
                  <TableCell>
                    <Link
                      to="/engenharia/pmoc/$planId"
                      params={{ planId: plan._id }}
                      className="font-medium text-primary hover:underline"
                    >
                      {plan.customerName}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {[distinctSiteName(plan), plan.name].filter(Boolean).join(" · ")}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {competenceLabel(plan.startCompetence)} a {competenceLabel(plan.endCompetence)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">Todo dia {plan.visitDay}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {plan.technicianName ?? <span className="text-amber-700">Sem técnico</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{plan.equipmentCount}</TableCell>
                  <TableCell>
                    <PlanStatusBadge plan={plan} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {creating ? <PlanFormDialog onClose={() => setCreating(false)} /> : null}
    </div>
  );
}
