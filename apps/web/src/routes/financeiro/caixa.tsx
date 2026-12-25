import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { CashPage } from "@/components/financeiro/cash-page";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/financeiro/caixa")({
  component: () => (
    <PermissionGate permissions={["caixa.read"]}>
      <AuthShell>
        <CashPage />
      </AuthShell>
    </PermissionGate>
  ),
});
