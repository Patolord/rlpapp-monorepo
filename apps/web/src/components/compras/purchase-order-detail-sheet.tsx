import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatCurrency, formatDate, formatDateTime } from "@rlpapp/shared";
import {
  PURCHASE_ORDER_BILLING_LABELS,
  PURCHASE_ORDER_DELIVERY_LOCATION_LABELS,
} from "@rlpapp/shared/compras/purchaseOrders";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { FileText, Link2, Paperclip, Pencil, Trash2, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { PurchaseOrderFormDialog } from "@/components/compras/purchase-order-form-dialog";
import { PurchaseOrderPdfDialog } from "@/components/compras/purchase-order-pdf-dialog";
import { PurchaseOrderStatusBadge } from "@/components/compras/purchase-order-status-badge";
import { PurchaseOrderStatusDialog } from "@/components/compras/purchase-order-status-dialog";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useCan } from "@/hooks/use-can";
import {
  purchaseOrderActions,
  type PurchaseOrderAction,
} from "@/lib/compras/purchase-order-actions";
import { obraLinkSlug } from "@/lib/engenharia/obra-paths";
import { getErrorMessage } from "@/lib/errors";

type PurchaseOrderDetail = NonNullable<FunctionReturnType<typeof api.purchaseOrders.get>>;

/**
 * Detalhe de uma OC: todos os campos, o PDF, as outras obras com o mesmo
 * número e, para quem emite OCs, as ações de status, edição e anexo do PDF.
 * `onSelect` troca para outra OC (a reemitida ou a que a substitui).
 */
export function PurchaseOrderDetailSheet({
  purchaseOrderId,
  onOpenChange,
  onSelect,
  disciplineSuggestions,
}: {
  purchaseOrderId: Id<"purchaseOrders"> | null;
  onOpenChange: (open: boolean) => void;
  onSelect: (purchaseOrderId: Id<"purchaseOrders">) => void;
  disciplineSuggestions?: string[];
}) {
  const order = useQuery(
    api.purchaseOrders.get,
    purchaseOrderId ? { purchaseOrderId } : "skip"
  );
  return (
    <Sheet open={purchaseOrderId !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-lg">
        {order === undefined ? (
          <SheetHeader>
            <SheetTitle>Carregando OC…</SheetTitle>
          </SheetHeader>
        ) : order === null ? (
          <SheetHeader>
            <SheetTitle>OC não encontrada</SheetTitle>
            <SheetDescription>Ela pode ter sido excluída.</SheetDescription>
          </SheetHeader>
        ) : (
          <DetailBody
            order={order}
            onSelect={onSelect}
            onDeleted={() => onOpenChange(false)}
            disciplineSuggestions={disciplineSuggestions}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function DetailBody({
  order,
  onSelect,
  onDeleted,
  disciplineSuggestions,
}: {
  order: PurchaseOrderDetail;
  onSelect: (purchaseOrderId: Id<"purchaseOrders">) => void;
  onDeleted: () => void;
  disciplineSuggestions?: string[];
}) {
  const canWrite = useCan("compras.write");
  const canAuthorize = useCan("compras.autorizar");
  const removeDraft = useMutation(api.purchaseOrders.remove);
  const [editing, setEditing] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [action, setAction] = useState<PurchaseOrderAction | null>(null);
  const actions = purchaseOrderActions(order.status, { canAuthorize });

  async function handleDelete() {
    if (!window.confirm(`Excluir o rascunho da OC ${order.number}? Não dá para desfazer.`)) return;
    try {
      await removeDraft({ purchaseOrderId: order._id });
      toast.success(`Rascunho da OC ${order.number} excluído`);
      onDeleted();
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao excluir o rascunho"));
    }
  }

  const authorized = joinParts(order.authorizedAt, order.authorizedBy);
  const delivered = joinParts(order.deliveredAt, order.receivedBy);

  return (
    <>
      <SheetHeader>
        <div className="flex flex-wrap items-center gap-2 pr-8">
          <SheetTitle className="text-lg tabular-nums">OC {order.number}</SheetTitle>
          <PurchaseOrderStatusBadge status={order.status} />
        </div>
        <SheetDescription>
          {order.supplierName} · {formatCurrency(order.amountCents)}
        </SheetDescription>
      </SheetHeader>

      <div className="space-y-6 px-4 pb-6">
        {canWrite && actions.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {actions.map((item) => (
              <Button
                key={item.to}
                size="sm"
                variant={
                  item.kind === "forward" ? "default" : item.kind === "cancel" ? "destructive" : "outline"
                }
                onClick={() => setAction(item)}
              >
                {item.label}
              </Button>
            ))}
          </div>
        ) : null}
        {canWrite && !canAuthorize && order.status === "awaiting_authorization" ? (
          <p className="text-sm text-muted-foreground">
            A autorização fica com quem tem a permissão &ldquo;Autorizar ordens de compra&rdquo;.
          </p>
        ) : null}

        {order.supersededById ? (
          <Notice>
            Esta OC foi reemitida.{" "}
            <button
              type="button"
              className="font-medium underline"
              onClick={() => onSelect(order.supersededById!)}
            >
              Abrir a OC que a substitui
            </button>
          </Notice>
        ) : null}
        {order.sameNumberElsewhere.length > 0 ? (
          <Notice>
            Também lançada {order.sameNumberElsewhere.length === 1 ? "na obra" : "nas obras"}{" "}
            {order.sameNumberElsewhere.map((other, index) => (
              <span key={other.purchaseOrderId}>
                {index > 0 ? ", " : ""}
                <Link
                  to="/engenharia/obras/$obraSlug/compras"
                  params={{ obraSlug: obraLinkSlug({ slug: other.projectSlug, _id: other.projectId }) }}
                  className="font-medium underline"
                >
                  {other.projectLegacyNumber ?? other.projectName}
                </Link>
              </span>
            ))}
            .
          </Notice>
        ) : null}

        <section className="space-y-2">
          <h3 className="text-sm font-medium">PDF</h3>
          <div className="flex flex-wrap items-center gap-2">
            {order.pdfUrl ? (
              <Button size="sm" variant="outline" render={<a href={order.pdfUrl} target="_blank" rel="noreferrer" />}>
                <FileText />
                Abrir PDF
              </Button>
            ) : null}
            {order.pdfSharePointUrl ? (
              <Button
                size="sm"
                variant="outline"
                render={<a href={order.pdfSharePointUrl} target="_blank" rel="noreferrer" />}
              >
                <Link2 />
                Abrir no SharePoint
              </Button>
            ) : null}
            {!order.pdfUrl && !order.pdfSharePointUrl ? (
              <span className="text-sm text-muted-foreground">Sem PDF anexado.</span>
            ) : null}
            {canWrite ? (
              <Button size="sm" variant="ghost" onClick={() => setPdfOpen(true)}>
                <Paperclip />
                {order.hasPdf ? "Trocar PDF" : "Anexar PDF"}
              </Button>
            ) : null}
          </div>
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium">Dados da OC</h3>
            {canWrite && order.status !== "cancelled" ? (
              <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                <Pencil />
                Editar
              </Button>
            ) : null}
          </div>
          <dl className="grid grid-cols-[minmax(0,10rem)_1fr] gap-x-4 gap-y-2 text-sm">
            <DetailItem label="Obra">
              <Link
                to="/engenharia/obras/$obraSlug/compras"
                params={{ obraSlug: obraLinkSlug({ slug: order.projectSlug, _id: order.projectId }) }}
                className="hover:underline"
              >
                {order.projectLegacyNumber ? `${order.projectLegacyNumber} · ` : ""}
                {order.projectName}
              </Link>
            </DetailItem>
            <DetailItem label="Fornecedor">{order.supplierName}</DetailItem>
            <DetailItem label="Disciplina">{order.discipline}</DetailItem>
            <DetailItem label="Descrição">{order.description}</DetailItem>
            <DetailItem label="Valor">
              <span className="tabular-nums">{formatCurrency(order.amountCents)}</span>
            </DetailItem>
            <DetailItem label="Faturamento">
              {order.billing
                ? `${PURCHASE_ORDER_BILLING_LABELS[order.billing]}${
                    order.billing === "direct" && order.billedToCustomerName
                      ? ` (${order.billedToCustomerName})`
                      : ""
                  }`
                : null}
            </DetailItem>
            <DetailItem label="Local de entrega">
              {order.deliveryLocation
                ? PURCHASE_ORDER_DELIVERY_LOCATION_LABELS[order.deliveryLocation]
                : null}
            </DetailItem>
            <DetailItem label="Emissão">{formatDate(order.issuedAt)}</DetailItem>
            <DetailItem label="Autorização">{authorized}</DetailItem>
            <DetailItem label="Previsão de entrega">
              {order.expectedDeliveryAt ? formatDate(order.expectedDeliveryAt) : null}
            </DetailItem>
            <DetailItem label="Entrega">{delivered}</DetailItem>
            <DetailItem label="Nota fiscal">{order.invoiceNumber}</DetailItem>
            <DetailItem label="Observações">
              {order.notes ? <span className="whitespace-pre-wrap">{order.notes}</span> : null}
            </DetailItem>
            {order.supersedesId ? (
              <DetailItem label="Reemissão de">
                <button
                  type="button"
                  className="underline"
                  onClick={() => onSelect(order.supersedesId!)}
                >
                  Abrir a OC anterior
                </button>
              </DetailItem>
            ) : null}
            {order.externalSource ? (
              <DetailItem label="Origem">
                {order.externalSource}
                {order.externalId ? ` · ${order.externalId}` : ""}
              </DetailItem>
            ) : null}
          </dl>
          <p className="text-xs text-muted-foreground">
            Lançada em {formatDateTime(order.createdAt)}
            {order.updatedAt ? ` · atualizada em ${formatDateTime(order.updatedAt)}` : ""}
          </p>
        </section>

        {canWrite && order.status === "draft" ? (
          <Button size="sm" variant="destructive" onClick={() => void handleDelete()}>
            <Trash2 />
            Excluir rascunho
          </Button>
        ) : null}
      </div>

      {canWrite ? (
        <>
          <PurchaseOrderStatusDialog
            order={order}
            action={action}
            onOpenChange={(open) => {
              if (!open) setAction(null);
            }}
          />
          <PurchaseOrderPdfDialog order={order} open={pdfOpen} onOpenChange={setPdfOpen} />
          <PurchaseOrderFormDialog
            open={editing}
            onOpenChange={setEditing}
            order={order}
            disciplineSuggestions={disciplineSuggestions}
          />
        </>
      ) : null}
    </>
  );
}

/** "12/03/2026 · Fulano", só a data ou só o nome; null sem nenhum. */
function joinParts(at: number | null, by: string | null): string | null {
  const parts = [at ? formatDate(at) : null, by].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-2 rounded-md border border-status-warning/40 bg-status-warning/10 px-3 py-2 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-status-warning" />
      <p>{children}</p>
    </div>
  );
}

function DetailItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children ?? "—"}</dd>
    </>
  );
}
