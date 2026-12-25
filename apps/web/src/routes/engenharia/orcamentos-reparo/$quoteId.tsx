import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { RepairQuotePage } from "@/components/orcamentos-reparo/repair-quote-page";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/engenharia/orcamentos-reparo/$quoteId")({
  component: Page,
});

function Page() {
  const { quoteId } = Route.useParams();
  return (
    <PermissionGate permissions={["ordens.read"]}>
      <AuthShell>
        <div className="mx-auto max-w-5xl">
          <RepairQuotePage quoteId={quoteId} />
        </div>
      </AuthShell>
    </PermissionGate>
  );
}
