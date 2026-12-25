import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import {
  formatServiceOrderNumber,
  SERVICE_ORDER_STATUS_LABELS,
} from "@rlpapp/shared/manutencao/serviceOrders";
import { visitTitle } from "@rlpapp/shared/manutencao/sites";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { ArrowLeft, Check, Printer, Send } from "lucide-react";
import { lazy, useMemo, useState } from "react";

import { LazyMapFrame } from "@/components/leaflet/lazy-map-frame";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";
import {
  clockTime,
  SERVICE_ORDER_STATUS_VARIANT,
  shortDateTime,
  type ServiceOrderDetail,
} from "@/lib/engenharia/service-orders";
import { runWithToast } from "@/lib/errors";

import { OrderRepairQuotes } from "@/components/orcamentos-reparo/order-repair-quotes";

import { CustomerReportDialog } from "./customer-report-dialog";
import { ServiceOrderChat } from "./service-order-chat";
import { CancelServiceOrderDialog, LinkCustomerDialog } from "./service-order-dialogs";
import { ServiceOrderFormDialog } from "./service-order-form-dialog";
import { ServiceOrderReport } from "./service-order-report";
import type { VisitMapPoint } from "./visit-points-map";

const VisitPointsMap = lazy(() => import("./visit-points-map"));

function VisitLocation({ order }: { order: ServiceOrderDetail }) {
  const points = useMemo<VisitMapPoint[]>(
    () =>
      [
        { name: "Check-in", point: order.checkIn },
        { name: "Check-out", point: order.checkOut },
      ].flatMap(({ name, point }) =>
        point?.lat !== undefined && point.lng !== undefined
          ? [
              {
                label: `${name} às ${clockTime(point.at)}`,
                latitude: point.lat,
                longitude: point.lng,
              },
            ]
          : []
      ),
    [order.checkIn, order.checkOut]
  );
  if (!order.checkIn) return null;
  return (
    <section className="space-y-2 rounded-xl border bg-card p-4">
      <h2 className="text-base font-semibold">Onde foi o check-in</h2>
      {points.length > 0 ? (
        <LazyMapFrame className="h-56">
          <div className="isolate h-56">
            <VisitPointsMap points={points} />
          </div>
        </LazyMapFrame>
      ) : (
        <p className="text-sm text-muted-foreground">
          {order.externalSource
            ? "A planilha do Auvo não traz a posição do check-in."
            : "O celular não conseguiu ler a posição nesta visita."}
        </p>
      )}
    </section>
  );
}

export function ServiceOrderDetailPage({ orderId }: { orderId: string }) {
  const id = orderId as Id<"serviceOrders">;
  const order = useQuery(api.serviceOrders.get, { orderId: id });
  const resolvePending = useMutation(api.serviceOrders.resolvePendingNote);
  const canWrite = useCan("ordens.write");
  const [dialog, setDialog] = useState<"edit" | "cancel" | "link" | "report" | null>(null);

  if (order === undefined) return <LoadingState />;
  if (order === null) {
    return <EmptyState title="Ordem de serviço não encontrada" />;
  }

  const closeDialog = () => setDialog(null);
  const isOpen = order.status === "scheduled" || order.status === "in_progress";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to="/engenharia/ordens-servico"
            aria-label="Voltar para a lista"
            className={buttonVariants({ variant: "ghost", size: "icon" })}
          >
            <ArrowLeft />
          </Link>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold">{formatServiceOrderNumber(order.number)}</h1>
              <Badge variant={SERVICE_ORDER_STATUS_VARIANT[order.status]}>
                {SERVICE_ORDER_STATUS_LABELS[order.status]}
              </Badge>
              {order.pendingOpen ? <Badge variant="danger">Pendência</Badge> : null}
              {order.reportSentAt ? <Badge variant="muted">Relatório enviado</Badge> : null}
              {order.externalSource === "AUVO" ? (
                <Badge variant="muted">Auvo, tarefa {order.externalId}</Badge>
              ) : null}
            </div>
            <p className="truncate text-sm text-muted-foreground">
              {order.siteId ? (
                <Link
                  to="/engenharia/locais/$siteId"
                  params={{ siteId: order.siteId }}
                  className="text-primary hover:underline"
                >
                  {visitTitle(order)}
                </Link>
              ) : (
                order.customerName
              )}{" "}
              · {order.externalSource ? "importada" : "aberta"} por {order.createdByName} em{" "}
              {shortDateTime(order.createdAt)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {canWrite && isOpen ? (
            <Button variant="outline" onClick={() => setDialog("cancel")}>
              Cancelar OS
            </Button>
          ) : null}
          {canWrite && order.status === "scheduled" ? (
            <Button variant="outline" onClick={() => setDialog("edit")}>
              Alterar
            </Button>
          ) : null}
          {canWrite && order.pendingOpen ? (
            <Button
              onClick={() =>
                void runWithToast(
                  () => resolvePending({ orderId: id }),
                  "Pendência resolvida",
                  "Não foi possível resolver a pendência"
                )
              }
            >
              <Check />
              Marcar pendência como resolvida
            </Button>
          ) : null}
          <Button variant="outline" onClick={() => window.print()}>
            <Printer />
            Imprimir ou PDF
          </Button>
          {canWrite && order.status === "completed" ? (
            <Button
              variant={order.reportSentAt ? "outline" : "default"}
              onClick={() => setDialog("report")}
            >
              <Send />
              Enviar ao cliente
            </Button>
          ) : null}
        </div>
      </div>

      {order.status === "canceled" ? (
        <p className="rounded-lg border bg-card px-4 py-3 text-sm print:hidden">
          Cancelada{order.canceledAt ? ` em ${shortDateTime(order.canceledAt)}` : null}:{" "}
          {order.cancelReason}
        </p>
      ) : null}
      {order.customerId === null ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm print:hidden">
          <span>
            {order.externalSource
              ? "O cliente veio só com o nome do Auvo: esta OS ainda não está no cadastro dele."
              : "O técnico digitou o nome do cliente: esta OS ainda não está no cadastro dele."}
          </span>
          {canWrite ? (
            <Button size="sm" variant="outline" onClick={() => setDialog("link")}>
              Vincular cliente
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] print:block">
        <ServiceOrderReport
          // "Aberta no local" não vale para o que veio do Auvo sem hora marcada.
          order={
            order.externalSource && order.scheduledFor === null
              ? { ...order, scheduledFor: undefined }
              : order
          }
        />
        <div className="space-y-5 print:hidden">
          {order.siteNotes ? (
            <section className="space-y-1 rounded-xl border bg-card p-4">
              <h2 className="text-base font-semibold">Orientações do local</h2>
              <p className="text-sm whitespace-pre-line">{order.siteNotes}</p>
            </section>
          ) : null}
          <OrderRepairQuotes orderId={id} canCreate={canWrite && order.status === "completed"} />
          <ServiceOrderChat orderId={id} canWrite={canWrite} />
          <VisitLocation order={order} />
        </div>
      </div>

      {dialog === "edit" ? <ServiceOrderFormDialog order={order} onClose={closeDialog} /> : null}
      {dialog === "report" ? <CustomerReportDialog order={order} onClose={closeDialog} /> : null}
      {dialog === "cancel" ? <CancelServiceOrderDialog orderId={id} onClose={closeDialog} /> : null}
      {dialog === "link" ? (
        <LinkCustomerDialog orderId={id} typedName={order.customerName} onClose={closeDialog} />
      ) : null}
    </div>
  );
}
