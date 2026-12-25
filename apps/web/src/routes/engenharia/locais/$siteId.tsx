import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { SiteDetailPage } from "@/components/locais/site-detail-page";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/engenharia/locais/$siteId")({
  component: Page,
});

function Page() {
  const { siteId } = Route.useParams();
  return (
    <PermissionGate permissions={["ordens.read"]}>
      <AuthShell>
        <div className="mx-auto max-w-6xl">
          <SiteDetailPage siteId={siteId} />
        </div>
      </AuthShell>
    </PermissionGate>
  );
}
