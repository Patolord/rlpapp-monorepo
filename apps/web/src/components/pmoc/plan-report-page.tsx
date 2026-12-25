import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { ArrowLeft } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import type { PlanDetail } from "@/lib/engenharia/pmoc";

import { PlanReportDocument } from "./plan-report-document";
import { PlanReportFrame } from "./plan-report-frame";

function Report({ plan, from, to }: { plan: PlanDetail; from: string; to: string }) {
  const visits = useQuery(api.maintenancePlans.report, { planId: plan._id, from, to });
  if (visits === undefined) return <LoadingState />;
  return <PlanReportDocument plan={plan} visits={visits} from={from} to={to} />;
}

/** Relatório do PMOC para imprimir ou salvar em PDF. */
export function PlanReportPage({ planId }: { planId: string }) {
  const plan = useQuery(api.maintenancePlans.get, { planId: planId as Id<"maintenancePlans"> });

  if (plan === undefined) return <LoadingState />;
  if (plan === null) return <EmptyState title="Plano de PMOC não encontrado" />;

  return (
    <PlanReportFrame
      plan={plan}
      back={
        <Link
          to="/engenharia/pmoc/$planId"
          params={{ planId }}
          aria-label="Voltar para o plano"
          className={buttonVariants({ variant: "ghost", size: "icon" })}
        >
          <ArrowLeft />
        </Link>
      }
    >
      {(period) => <Report plan={plan} {...period} />}
    </PlanReportFrame>
  );
}
