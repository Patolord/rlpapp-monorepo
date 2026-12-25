import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { RepairQuotesPage } from "@/components/orcamentos-reparo/repair-quotes-page";
import { PermissionGate } from "@/components/role-area-gate";
import { parseRepairQueue, type RepairQueue } from "@/lib/engenharia/repair-quotes";

export const Route = createFileRoute("/engenharia/orcamentos-reparo/")({
  validateSearch: (search: Record<string, unknown>): { fila?: RepairQueue } => ({
    fila: parseRepairQueue(search.fila),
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
          <RepairQuotesPage
            queue={fila ?? "a-preparar"}
            onQueueChange={(queue) => void navigate({ search: { fila: queue }, replace: true })}
          />
        </div>
      </AuthShell>
    </PermissionGate>
  );
}
