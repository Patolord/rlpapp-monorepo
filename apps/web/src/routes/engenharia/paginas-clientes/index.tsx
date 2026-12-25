import { createFileRoute } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { CustomerLinksPage } from "@/components/paginas-clientes/customer-links-page";
import { PermissionGate } from "@/components/role-area-gate";
import { CUSTOMER_LINK_TABS, type CustomerLinkTab } from "@/lib/engenharia/customer-page";

export const Route = createFileRoute("/engenharia/paginas-clientes/")({
  // `?aba=pedidos` é o endereço do aviso de pedido novo.
  validateSearch: (search: Record<string, unknown>): { aba?: CustomerLinkTab } => ({
    aba: CUSTOMER_LINK_TABS.find((tab) => tab === search.aba),
  }),
  component: Page,
});

function Page() {
  const { aba } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PermissionGate permissions={["ordens.read"]}>
      <AuthShell>
        <div className="mx-auto max-w-6xl">
          <CustomerLinksPage
            tab={aba}
            onTabChange={(tab) => void navigate({ search: { aba: tab }, replace: true })}
          />
        </div>
      </AuthShell>
    </PermissionGate>
  );
}
