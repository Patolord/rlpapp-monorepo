import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { RoutinesPage } from "@/components/preventivas/routines-page";
import { PermissionGate } from "@/components/role-area-gate";
import { parseRoutineView, type RoutineView } from "@/lib/engenharia/routines";

export const Route = createFileRoute("/engenharia/preventivas/")({
  // `?fila=` abre a tela numa aba (o aviso da conferência semanal usa).
  validateSearch: (search: Record<string, unknown>): { fila?: RoutineView } => ({
    fila: parseRoutineView(search.fila),
  }),
  component: Page,
});

function Page() {
  const { fila } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PermissionGate permissions={["ordens.read"]}>
      <AuthShell>
        <div className="mx-auto max-w-6xl">
          <RoutinesPage
            view={fila ?? "rotinas"}
            onViewChange={(view) => void navigate({ search: { fila: view }, replace: true })}
          />
        </div>
      </AuthShell>
    </PermissionGate>
  );
}
