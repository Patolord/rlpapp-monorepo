import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { ResultRankingPage } from "@/components/engenharia/resultado/result-ranking-page";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/engenharia/resultados")({
  component: () => (
    <PermissionGate permissions={["resultado.read"]}>
      <AuthShell>
        <ResultRankingPage />
      </AuthShell>
    </PermissionGate>
  ),
});
