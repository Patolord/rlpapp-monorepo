import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { EngineeringHome } from "@/components/engenharia/inicio/engineering-home";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/engenharia/")({
  component: () => (
    <PermissionGate permissions={["obras.read"]}>
      <AuthShell>
        <EngineeringHome />
      </AuthShell>
    </PermissionGate>
  ),
});
