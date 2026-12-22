import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { AtendimentosPage, type AtendimentosSearch } from "@/components/atendimentos/atendimentos-page";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/atendimentos/")({
  validateSearch: (search: Record<string, unknown>): AtendimentosSearch => ({
    aba: search.aba === "protocolos" ? "protocolos" : undefined,
    atendimento: typeof search.atendimento === "string" ? search.atendimento : undefined,
  }),
  component: AtendimentosRoute,
});

function AtendimentosRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PermissionGate permissions={["atendimentos.read"]}>
      <AuthShell>
        <AtendimentosPage search={search} onSearchChange={(next) => void navigate({ search: next })} />
      </AuthShell>
    </PermissionGate>
  );
}
