import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Calculator, ExternalLink, Package, ReceiptText } from "lucide-react";

import { AuthShell } from "@/components/auth-shell";
import { ProjectPurchaseOrders } from "@/components/compras/project-purchase-orders";
import { ProjectTakeoffsCard } from "@/components/compras/project-takeoffs-card";
import { ShoppingListCard } from "@/components/compras/shopping-list-card";
import { ProjectShell } from "@/components/engenharia/project-shell";
import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";
import { useObraProjectId } from "@/lib/engenharia/obra-context";
import { obraLinkSlug } from "@/lib/engenharia/obra-paths";
import { PermissionGate } from "@/components/role-area-gate";

export const Route = createFileRoute("/engenharia/obras/$obraSlug/compras")({
  component: () => (
    // OCs: compras ou contratos (o saldo contra o contrato); takeoffs: suprimentos.
    <PermissionGate permissions={["compras.read", "contratos.read", "suprimentos.read"]}>
      <ComprasPage />
    </PermissionGate>
  ),
});

function ComprasPage() {
  const projectId = useObraProjectId();
  return (
    <AuthShell>
      <ProjectShell projectId={projectId}>
        {(project) => (
          <ComprasContent
            projectId={projectId as Id<"projects">}
            obraSlug={obraLinkSlug(project)}
          />
        )}
      </ProjectShell>
    </AuthShell>
  );
}

function ComprasContent({
  projectId,
  obraSlug,
}: {
  projectId: Id<"projects">;
  obraSlug: string;
}) {
  const canOrders = useCan("compras.read", "contratos.read");
  const canTakeoffs = useCan("suprimentos.read");
  // As telas gerais de Compras ficam na área de Compras.
  const canComprasArea = useCan("compras.read");

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-xl font-bold">Compras da obra</h2>
          <p className="text-sm text-muted-foreground">
            {canOrders && canTakeoffs
              ? "Ordens de compra, takeoffs e atalhos para o departamento de Compras."
              : canOrders
                ? "Ordens de compra da obra e o saldo contra o contrato de material."
                : "Takeoffs deste projeto e atalhos para o departamento de Compras."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canTakeoffs ? (
            <Button
              variant="outline"
              size="sm"
              render={
                <Link
                  to="/engenharia/obras/$obraSlug/orcamento"
                  params={{ obraSlug }}
                />
              }
            >
              <Calculator />
              Abrir orçamento
            </Button>
          ) : null}
          {canComprasArea ? (
            <>
              <Button
                variant="outline"
                size="sm"
                render={<Link to="/compras/ordens" />}
              >
                <ReceiptText />
                Todas as OCs
              </Button>
              <Button
                variant="outline"
                size="sm"
                render={<Link to="/compras/takeoffs" />}
              >
                <ExternalLink />
                Takeoffs gerais
              </Button>
              <Button
                variant="outline"
                size="sm"
                render={<Link to="/compras/materiais" />}
              >
                <Package />
                Materiais
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {canTakeoffs ? <ShoppingListCard projectId={projectId} /> : null}
      {canOrders ? <ProjectPurchaseOrders projectId={projectId} /> : null}
      {canTakeoffs ? (
        <ProjectTakeoffsCard projectId={projectId} obraSlug={obraSlug} />
      ) : null}
    </div>
  );
}
