import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { competenceLabel, PMOC_FREQUENCY_LABELS } from "@rlpapp/shared/manutencao/pmoc";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { ArrowLeft, FileText, Pencil } from "lucide-react";
import { useState } from "react";

import { ServiceOrdersTable } from "@/components/ordens-servico/service-orders-table";
import { Button, buttonVariants } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";
import { runWithToast } from "@/lib/errors";

import { PlanEquipmentSection } from "./plan-equipment-section";
import { PlanFormDialog } from "./plan-form-dialog";
import { PlanStatusBadge } from "./pmoc-page";

export function PlanDetailPage({ planId }: { planId: string }) {
  const id = planId as Id<"maintenancePlans">;
  const plan = useQuery(api.maintenancePlans.get, { planId: id });
  const close = useMutation(api.maintenancePlans.close);
  const canWrite = useCan("ordens.write");
  const [editing, setEditing] = useState(false);

  if (plan === undefined) return <LoadingState />;
  if (plan === null) return <EmptyState title="Plano de PMOC não encontrado" />;

  const editable = canWrite && plan.active;

  function handleClose() {
    if (
      !window.confirm("Encerrar este plano? As visitas que ainda não começaram são canceladas.")
    ) {
      return;
    }
    void runWithToast(
      () => close({ planId: id }),
      "Plano encerrado",
      "Não foi possível encerrar o plano"
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to="/engenharia/pmoc"
            aria-label="Voltar para os planos"
            className={buttonVariants({ variant: "ghost", size: "icon" })}
          >
            <ArrowLeft />
          </Link>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold">{plan.customerName}</h1>
              <PlanStatusBadge plan={plan} />
            </div>
            <p className="text-sm text-muted-foreground">
              {plan.siteId ? (
                <>
                  <Link
                    to="/engenharia/locais/$siteId"
                    params={{ siteId: plan.siteId }}
                    className="text-primary hover:underline"
                  >
                    {plan.siteName}
                  </Link>
                  {" · "}
                </>
              ) : null}
              {plan.name}
              {plan.address ? ` · ${plan.address}` : null}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {editable ? (
            <>
              <Button variant="outline" onClick={handleClose}>
                Encerrar
              </Button>
              <Button variant="outline" onClick={() => setEditing(true)}>
                <Pencil />
                Editar ou renovar
              </Button>
            </>
          ) : null}
          <Link
            to="/engenharia/pmoc/$planId/relatorio"
            params={{ planId }}
            className={buttonVariants()}
          >
            <FileText />
            Relatório
          </Link>
        </div>
      </div>

      <dl className="grid gap-4 rounded-xl border bg-card p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">Vigência</dt>
          <dd className="font-medium tabular-nums">
            {competenceLabel(plan.startCompetence)} a {competenceLabel(plan.endCompetence)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Visita</dt>
          <dd className="font-medium">Todo dia {plan.visitDay}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Técnico</dt>
          <dd className="font-medium">{plan.technicianName ?? "Sem técnico"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Responsável técnico</dt>
          <dd className="font-medium">
            {plan.responsibleName} · {plan.responsibleRegistry}
          </dd>
        </div>
      </dl>

      <PlanEquipmentSection plan={plan} canWrite={editable} />

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Visitas</h2>
        {plan.visits.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhuma visita ainda. Elas entram quando a vigência começa.
          </p>
        ) : (
          <ServiceOrdersTable orders={plan.visits} />
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Atividades por equipamento</h2>
        <ul className="divide-y rounded-xl border bg-card text-sm">
          {plan.activities.map((activity) => (
            <li key={activity.id} className="flex justify-between gap-4 px-4 py-2">
              <span>{activity.label}</span>
              <span className="shrink-0 text-muted-foreground">
                {PMOC_FREQUENCY_LABELS[activity.frequency]}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {editing ? <PlanFormDialog plan={plan} onClose={() => setEditing(false)} /> : null}
    </div>
  );
}
