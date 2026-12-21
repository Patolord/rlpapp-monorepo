import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { PlanDetailPage } from "@/components/pmoc/plan-detail-page";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/engenharia/pmoc/$planId/")({
  component: Page,
});

function Page() {
  const { planId } = Route.useParams();
  return (
    <PermissionGate permissions={["ordens.read"]}>
      <AuthShell>
        <div className="mx-auto max-w-6xl">
          <PlanDetailPage planId={planId} />
        </div>
      </AuthShell>
    </PermissionGate>
  );
}
