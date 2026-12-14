import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { MapaPage } from "@/components/mapa/mapa-page";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/mapa/")({
  component: () => (
    <PermissionGate permissions={["obras.read"]}>
      <AuthShell>
        <MapaPage />
      </AuthShell>
    </PermissionGate>
  ),
});
