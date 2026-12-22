import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { ScreensPage } from "@/components/configuracoes/telas/screens-page";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/configuracoes/telas")({
  component: () => (
    <AuthShell>
      <PermissionGate permissions={["admin.manage"]}>
        <ScreensPage />
      </PermissionGate>
    </AuthShell>
  ),
});
