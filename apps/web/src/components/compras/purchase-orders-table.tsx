import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatCurrency, formatDate } from "@rlpapp/shared";
import { disciplineLabel } from "@rlpapp/shared/compras/disciplines";
import type { expandPurchaseOrderRows } from "@rlpapp/shared/compras/purchaseOrderRows";
import { isPurchaseOrderDeliveryOverdue } from "@rlpapp/shared/compras/purchaseOrders";
import { Link } from "@tanstack/react-router";
import { FileText, Link2 } from "lucide-react";

import { PurchaseOrderStatusBadge } from "@/components/compras/purchase-order-status-badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { obraLinkSlug } from "@/lib/engenharia/obra-paths";
import { cn } from "@/lib/utils";

export type PurchaseOrderRow = ReturnType<
  typeof expandPurchaseOrderRows<Id<"purchaseOrders">, Id<"projects">>
>[number];

/**
 * OCs em tabela. Clicar na linha (ou no número) abre o detalhe; com
 * `showProject` entra a coluna da obra, com link para a aba Compras dela.
 */
export function PurchaseOrdersTable({
  orders,
  loading,
  emptyMessage,
  showProject = false,
  now,
  onSelect,
}: {
  orders: PurchaseOrderRow[];
  loading: boolean;
  emptyMessage: string;
  showProject?: boolean;
  /** Para marcar a previsão de entrega vencida. */
  now: number;
  onSelect: (purchaseOrderId: Id<"purchaseOrders">) => void;
}) {
  const columns = showProject ? 10 : 9;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Número</TableHead>
          {showProject ? <TableHead>Obra</TableHead> : null}
          <TableHead>Fornecedor</TableHead>
          <TableHead>Disciplina</TableHead>
          <TableHead className="text-right">Valor</TableHead>
          <TableHead>Emissão</TableHead>
          <TableHead>Previsão / entrega</TableHead>
          <TableHead>NF</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="w-10">
            <span className="sr-only">PDF</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {orders.length === 0 ? (
          <TableRow>
            <TableCell colSpan={columns} className="py-10 text-center text-muted-foreground">
              {loading ? "Carregando..." : emptyMessage}
            </TableCell>
          </TableRow>
        ) : null}
        {orders.map((order) => (
          <TableRow
            key={order._id}
            className={cn(
              "cursor-pointer",
              order.status === "cancelled" || order.supersededById
                ? "text-muted-foreground"
                : undefined
            )}
            onClick={() => onSelect(order._id)}
          >
            <TableCell className="font-medium tabular-nums">
              <button
                type="button"
                className="rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect(order._id);
                }}
              >
                {order.number}
              </button>
              {order.supersededById ? (
                <div className="text-xs font-normal text-muted-foreground">Reemitida</div>
              ) : null}
            </TableCell>
            {showProject ? (
              <TableCell className="max-w-48">
                <Link
                  to="/engenharia/obras/$obraSlug/compras"
                  params={{
                    obraSlug: obraLinkSlug({ slug: order.projectSlug, _id: order.projectId }),
                  }}
                  className="block truncate hover:underline"
                  onClick={(event) => event.stopPropagation()}
                >
                  {order.projectLegacyNumber ? `${order.projectLegacyNumber} · ` : ""}
                  {order.projectName}
                </Link>
              </TableCell>
            ) : null}
            <TableCell className="max-w-56">
              <div className="truncate">{order.supplierName}</div>
              {order.description ? (
                <div className="truncate text-xs text-muted-foreground">{order.description}</div>
              ) : null}
            </TableCell>
            <TableCell>{order.discipline ? disciplineLabel(order.discipline) : "—"}</TableCell>
            <TableCell className="text-right tabular-nums">
              {formatCurrency(order.amountCents)}
            </TableCell>
            <TableCell className="tabular-nums">{formatDate(order.issuedAt)}</TableCell>
            <TableCell className="tabular-nums">
              <DeliveryCell order={order} now={now} />
            </TableCell>
            <TableCell className="tabular-nums">{order.invoiceNumber ?? "—"}</TableCell>
            <TableCell>
              <PurchaseOrderStatusBadge status={order.status} />
            </TableCell>
            <TableCell>
              <PdfCell order={order} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function DeliveryCell({ order, now }: { order: PurchaseOrderRow; now: number }) {
  if (order.deliveredAt) {
    return (
      <span>
        {formatDate(order.deliveredAt)}
        <span className="ml-1 text-xs text-muted-foreground">entregue</span>
      </span>
    );
  }
  if (!order.expectedDeliveryAt) return <span className="text-muted-foreground">—</span>;
  const overdue = isPurchaseOrderDeliveryOverdue(order, now);
  return (
    <span className={overdue ? "font-medium text-destructive" : undefined}>
      {formatDate(order.expectedDeliveryAt)}
      <span className="ml-1 text-xs font-normal text-muted-foreground">
        {overdue ? "atrasada" : "previsão"}
      </span>
    </span>
  );
}

function PdfCell({ order }: { order: PurchaseOrderRow }) {
  if (order.pdfSharePointUrl) {
    return (
      <a
        href={order.pdfSharePointUrl}
        target="_blank"
        rel="noreferrer"
        className="inline-flex text-muted-foreground hover:text-foreground"
        aria-label={`Abrir o PDF da OC ${order.number} no SharePoint`}
        title="PDF no SharePoint"
        onClick={(event) => event.stopPropagation()}
      >
        <Link2 className="size-4" />
      </a>
    );
  }
  if (order.hasPdf) {
    return (
      <span title="PDF anexado (abra a OC)" className="inline-flex text-muted-foreground">
        <FileText className="size-4" aria-label="PDF anexado" />
      </span>
    );
  }
  return null;
}
