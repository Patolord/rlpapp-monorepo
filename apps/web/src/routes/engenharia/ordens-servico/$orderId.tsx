import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { ServiceOrderDetailPage } from "@/components/ordens-servico/service-order-detail-page";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/engenharia/ordens-servico/$orderId")({
  component: Page,
});

function Page() {
  const { orderId } = Route.useParams();
  return (
    <PermissionGate permissions={["ordens.read"]}>
      <AuthShell>
        <div className="mx-auto max-w-6xl">
          <ServiceOrderDetailPage orderId={orderId} />
        </div>
      </AuthShell>
    </PermissionGate>
  );
}
