import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { ServiceOrderFormsPage } from "@/components/ordens-servico/forms-page";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/engenharia/ordens-servico/formularios")({
  component: Page,
});

function Page() {
  return (
    <PermissionGate permissions={["ordens.read"]}>
      <AuthShell>
        <div className="mx-auto max-w-6xl">
          <ServiceOrderFormsPage />
        </div>
      </AuthShell>
    </PermissionGate>
  );
}
