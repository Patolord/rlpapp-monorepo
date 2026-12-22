import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { EquipesPage } from "@/components/engenharia/equipes-page";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/engenharia/equipes")({
  component: () => (
    <PermissionGate permissions={["obras.read"]}>
      <AuthShell>
        <EquipesPage />
      </AuthShell>
    </PermissionGate>
  ),
});
