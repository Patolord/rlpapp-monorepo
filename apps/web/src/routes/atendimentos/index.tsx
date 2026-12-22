import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { InboxWorkspace } from "@/components/atendimentos/inbox-workspace";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/atendimentos/")({
  component: () => (
    <PermissionGate permissions={["atendimentos.read"]}>
      <AuthShell>
        <InboxWorkspace />
      </AuthShell>
    </PermissionGate>
  ),
});
