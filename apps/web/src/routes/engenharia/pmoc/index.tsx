import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { PmocPage } from "@/components/pmoc/pmoc-page";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/engenharia/pmoc/")({
  component: Page,
});

function Page() {
  return (
    <PermissionGate permissions={["ordens.read"]}>
      <AuthShell>
        <div className="mx-auto max-w-6xl">
          <PmocPage />
        </div>
      </AuthShell>
    </PermissionGate>
  );
}
