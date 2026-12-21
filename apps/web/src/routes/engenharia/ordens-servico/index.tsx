import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { ServiceOrdersPage } from "@/components/ordens-servico/service-orders-page";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/engenharia/ordens-servico/")({
  component: Page,
});

function Page() {
  return (
    <PermissionGate permissions={["ordens.read"]}>
      <AuthShell>
        <div className="mx-auto max-w-6xl">
          <ServiceOrdersPage />
        </div>
      </AuthShell>
    </PermissionGate>
  );
}
