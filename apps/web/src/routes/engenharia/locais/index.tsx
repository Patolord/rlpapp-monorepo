import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { SitesPage } from "@/components/locais/sites-page";
import { PermissionGate } from "@/components/role-area-gate";
import { parseSiteView, type SiteView } from "@/lib/engenharia/sites";

export const Route = createFileRoute("/engenharia/locais/")({
  validateSearch: (search: Record<string, unknown>): { ver?: SiteView } => ({
    ver: parseSiteView(search.ver),
  }),
  component: Page,
});

function Page() {
  const { ver } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PermissionGate permissions={["ordens.read"]}>
      <AuthShell>
        <div className="mx-auto max-w-6xl">
          <SitesPage
            view={ver ?? "em-uso"}
            onViewChange={(view) => void navigate({ search: { ver: view }, replace: true })}
          />
        </div>
      </AuthShell>
    </PermissionGate>
  );
}
