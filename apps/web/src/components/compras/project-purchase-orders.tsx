import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { expandPurchaseOrderRows } from "@rlpapp/shared/compras/purchaseOrderRows";
import { useQuery } from "convex/react";
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";

import { ProjectPurchaseSummary } from "@/components/compras/project-purchase-summary";
import { PurchaseOrderDetailSheet } from "@/components/compras/purchase-order-detail-sheet";
import { PurchaseOrderFormDialog } from "@/components/compras/purchase-order-form-dialog";
import { PurchaseOrdersTable } from "@/components/compras/purchase-orders-table";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useCan } from "@/hooks/use-can";
import { useNow } from "@/hooks/use-now";

/** Até onde a aba da obra lista (a maior obra tem poucas centenas de OCs). */
const PROJECT_LIST_LIMIT = 500;

/** As OCs da obra na aba Compras: resumo contra o contrato, tabela e emissão. */
export function ProjectPurchaseOrders({ projectId }: { projectId: Id<"projects"> }) {
  const result = useQuery(api.purchaseOrders.listRows, { projectId, limit: PROJECT_LIST_LIMIT });
  const orders = useMemo(() => result && expandPurchaseOrderRows(result), [result]);
  const canWrite = useCan("compras.write");
  // Renovado a cada minuto: a OC que passa do prazo com a tela aberta vira "atrasada".
  const now = useNow();
  const [selectedId, setSelectedId] = useState<Id<"purchaseOrders"> | null>(null);
  const [creating, setCreating] = useState(false);

  const disciplines = useMemo(
    () =>
      [...new Set((orders ?? []).flatMap((o) => (o.discipline ? [o.discipline] : [])))].sort(
        (a, b) => a.localeCompare(b, "pt-BR")
      ),
    [orders]
  );

  return (
    <section className="space-y-4" aria-labelledby="obra-ocs-title">
      <ProjectPurchaseSummary projectId={projectId} />
      <Card>
        <CardHeader>
          <CardTitle id="obra-ocs-title" className="text-base">
            Ordens de compra{orders ? ` (${orders.length})` : ""}
          </CardTitle>
          {canWrite ? (
            <CardAction>
              <Button size="sm" onClick={() => setCreating(true)}>
                <Plus />
                Nova OC
              </Button>
            </CardAction>
          ) : null}
        </CardHeader>
        <CardContent className="p-0">
          <PurchaseOrdersTable
            orders={orders ?? []}
            loading={orders === undefined}
            emptyMessage={
              canWrite
                ? "Nenhuma OC nesta obra. Use “Nova OC” para emitir a primeira."
                : "Nenhuma OC nesta obra."
            }
            now={now}
            onSelect={setSelectedId}
          />
          {result && (!result.complete || result.orders.length >= PROJECT_LIST_LIMIT) ? (
            <p className="border-t px-6 py-3 text-xs text-muted-foreground">
              A lista mostra as OCs mais recentes da obra, não todas. Busque pelo número em Compras
              → Ordens de compra para achar uma OC mais antiga.
            </p>
          ) : null}
        </CardContent>
      </Card>

      <PurchaseOrderDetailSheet
        purchaseOrderId={selectedId}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
        onSelect={setSelectedId}
        disciplineSuggestions={disciplines}
      />
      {canWrite ? (
        <PurchaseOrderFormDialog
          open={creating}
          onOpenChange={setCreating}
          projectId={projectId}
          disciplineSuggestions={disciplines}
          onCreated={setSelectedId}
        />
      ) : null}
    </section>
  );
}
