import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { PermissionGate } from "@/components/role-area-gate";
import { TakeoffWorkspacesHub } from "@/components/takeoff/workspaces-hub";

export const Route = createFileRoute("/takeoff/_painel/app")({
  component: () => (
    <AuthShell>
      <PermissionGate permissions={["takeoff.use"]}>
        <TakeoffWorkspacesHub />
      </PermissionGate>
    </AuthShell>
  ),
});
