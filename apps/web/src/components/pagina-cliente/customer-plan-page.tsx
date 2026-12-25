import { api } from "@rlpapp/backend/convex/_generated/api";
import { LoadingState } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { ArrowLeft } from "lucide-react";

import { PlanReportDocument } from "@/components/pmoc/plan-report-document";
import { PlanReportFrame } from "@/components/pmoc/plan-report-frame";
import { buttonVariants } from "@/components/ui/button";
import type { ReportedPlan } from "@/lib/engenharia/pmoc";

import { CustomerPageClosed, CustomerPageShell } from "./customer-page-shell";

type PlanLink = { token: string; planId: string };

function Report({
  plan,
  period,
  ...link
}: PlanLink & { plan: ReportedPlan; period: { from: string; to: string } }) {
  const visits = useQuery(api.customerPages.planVisits, { ...link, ...period });
  if (visits === undefined) return <LoadingState />;
  return <PlanReportDocument plan={plan} visits={visits} {...period} />;
}

/** O relatório do PMOC, aberto a partir da página do cliente. */
export function CustomerPlanPage({ token, planId }: PlanLink) {
  const plan = useQuery(api.customerPages.plan, { token, planId });
  return (
    <CustomerPageShell>
      {plan === undefined ? (
        <LoadingState />
      ) : plan === null ? (
        <CustomerPageClosed />
      ) : (
        <PlanReportFrame
          plan={plan}
          back={
            <Link
              to="/cliente/$token"
              params={{ token }}
              search={{ aba: "pmoc" }}
              aria-label="Voltar"
              className={buttonVariants({ variant: "ghost", size: "icon" })}
            >
              <ArrowLeft />
            </Link>
          }
        >
          {(period) => <Report token={token} planId={planId} plan={plan} period={period} />}
        </PlanReportFrame>
      )}
    </CustomerPageShell>
  );
}
