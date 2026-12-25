import { createFileRoute, getRouteApi } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { AtendimentosPage, type AtendimentosSearch } from "@/components/atendimentos/atendimentos-page";
import { PermissionGate } from "@/components/role-area-gate";

// Pela id, e não por `Route`: importar `Route` prende esta tela ao arquivo de entrada, que muda a cada deploy.
const route = getRouteApi("/atendimentos/");

export const Route = createFileRoute("/atendimentos/")({
  validateSearch: (search: Record<string, unknown>): AtendimentosSearch => ({
    aba: search.aba === "protocolos" || search.aba === "propostas" ? search.aba : undefined,
    atendimento: typeof search.atendimento === "string" ? search.atendimento : undefined,
  }),
  component: AtendimentosRoute,
});

function AtendimentosRoute() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  return (
    <PermissionGate permissions={["atendimentos.read"]}>
      <AuthShell>
        <AtendimentosPage search={search} onSearchChange={(next) => void navigate({ search: next })} />
      </AuthShell>
    </PermissionGate>
  );
}
