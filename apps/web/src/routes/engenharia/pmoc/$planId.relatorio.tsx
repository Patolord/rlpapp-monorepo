import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { PlanReportPage } from "@/components/pmoc/plan-report-page";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/engenharia/pmoc/$planId/relatorio")({
  component: Page,
});

function Page() {
  const { planId } = Route.useParams();
  return (
    <PermissionGate permissions={["ordens.read"]}>
      <AuthShell>
        <div className="mx-auto max-w-6xl">
          <PlanReportPage planId={planId} />
        </div>
      </AuthShell>
    </PermissionGate>
  );
}
