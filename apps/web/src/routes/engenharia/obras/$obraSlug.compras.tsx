import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatDate } from "@rlpapp/shared";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { ArrowRight, Calculator, ExternalLink, Package, ReceiptText } from "lucide-react";

import { AuthShell } from "@/components/auth-shell";
import { ProjectPurchaseOrders } from "@/components/compras/project-purchase-orders";
import { TakeoffSourceBadge } from "@/components/compras/takeoff-source-badge";
import { ProjectShell } from "@/components/engenharia/project-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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

const STATUS_LABELS: Record<string, string> = {
  draft: "Rascunho",
  pricing: "Em precificação",
  quoted: "Cotado",
  approved: "Aprovado",
  archived: "Arquivado",
};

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

      {canOrders ? <ProjectPurchaseOrders projectId={projectId} /> : null}
      {canTakeoffs ? (
        <ProjectTakeoffsCard projectId={projectId} obraSlug={obraSlug} />
      ) : null}
    </div>
  );
}

function ProjectTakeoffsCard({
  projectId,
  obraSlug,
}: {
  projectId: Id<"projects">;
  obraSlug: string;
}) {
  const takeoffs = useQuery(api.takeoffs.list, { projectId });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Takeoffs do projeto</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        {takeoffs === undefined ? (
          <p className="px-6 py-8 text-sm text-muted-foreground">
            Carregando...
          </p>
        ) : takeoffs.length === 0 ? (
          <div className="space-y-3 px-6 py-10 text-center">
            <p className="text-sm text-muted-foreground">
              Nenhum takeoff nesta obra ainda. Crie um no orçamento para
              começar a acompanhar compras.
            </p>
            <Button
              render={
                <Link
                  to="/engenharia/obras/$obraSlug/orcamento"
                  params={{ obraSlug }}
                />
              }
            >
              Ir para orçamento
              <ArrowRight />
            </Button>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Itens</TableHead>
                <TableHead>Atualizado</TableHead>
                <TableHead className="w-28" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {takeoffs.map((t) => (
                <TableRow key={t._id}>
                  <TableCell className="font-medium">
                    <div className="flex flex-wrap items-center gap-2">
                      {t.name}
                      <TakeoffSourceBadge takeoff={t} />
                    </div>
                  </TableCell>
                  <TableCell>
                    {t.status ? (
                      <Badge variant="secondary">
                        {STATUS_LABELS[t.status] ?? t.status}
                      </Badge>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {t.itemCount}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatDate(t.updatedAt ?? t.createdAt)}
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="sm"
                      render={
                        <Link
                          to="/engenharia/obras/$obraSlug/orcamento"
                          params={{ obraSlug }}
                        />
                      }
                    >
                      Abrir
                      <ArrowRight />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
