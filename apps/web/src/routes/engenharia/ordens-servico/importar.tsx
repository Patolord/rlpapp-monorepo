import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { AuvoImportPage } from "@/components/ordens-servico/auvo-import-page";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/engenharia/ordens-servico/importar")({
  component: Page,
});

function Page() {
  return (
    <PermissionGate permissions={["ordens.write"]}>
      <AuthShell>
        <div className="mx-auto max-w-6xl">
          <AuvoImportPage />
        </div>
      </AuthShell>
    </PermissionGate>
  );
}
