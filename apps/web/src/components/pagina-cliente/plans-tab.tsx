import { formatDate } from "@rlpapp/shared/formatters";
import { competenceLabel } from "@rlpapp/shared/manutencao/pmoc";
import { Link } from "@tanstack/react-router";
import { FileText } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { CustomerPage } from "@/lib/engenharia/customer-page";

export function PlansTab({ token, plans }: { token: string; plans: CustomerPage["plans"] }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        O relatório serve para apresentar à Vigilância Sanitária. Abra e salve em PDF.
      </p>
      <ul className="divide-y rounded-xl border bg-card">
        {plans.map((plan) => (
          <li key={plan._id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
            <div className="min-w-0 text-sm">
              <div className="flex flex-wrap items-center gap-2 font-medium">
                {plan.name}
                {plan.active ? null : <Badge variant="muted">Encerrado</Badge>}
              </div>
              <p className="text-muted-foreground">
                {plan.equipmentCount === 1 ? "1 equipamento" : `${plan.equipmentCount} equipamentos`}
                {" · "}vigência de {competenceLabel(plan.startCompetence)} a{" "}
                {competenceLabel(plan.endCompetence)}
              </p>
              <p className="text-muted-foreground">
                {plan.lastVisitAt
                  ? `Última visita em ${formatDate(plan.lastVisitAt)}`
                  : "Nenhuma visita concluída ainda"}
                {" · "}responsável técnico: {plan.responsibleName}
              </p>
            </div>
            <Link
              to="/cliente/$token/pmoc/$planId"
              params={{ token, planId: plan._id }}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <FileText />
              Ver relatório
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
