import { api } from "@rlpapp/backend/convex/_generated/api";
import {
  formatServiceOrderNumber,
  SERVICE_ORDER_STATUS_LABELS,
} from "@rlpapp/shared/manutencao/serviceOrders";
import { visitTitle } from "@rlpapp/shared/manutencao/sites";
import { EmptyState } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { CircleCheck } from "lucide-react";
import { useState } from "react";

import { ServiceOrderFormDialog } from "@/components/ordens-servico/service-order-form-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { requestDescription, type CustomerRequestRow } from "@/lib/engenharia/customer-page";
import { shortDateTime } from "@/lib/engenharia/service-orders";
import { whatsAppNumber, whatsAppUrl } from "@/lib/engenharia/visit-report";

import { CloseRequestDialog } from "./close-request-dialog";

function RequestRow({
  request,
  onSchedule,
  onClose,
}: {
  request: CustomerRequestRow;
  onSchedule?: () => void;
  onClose?: () => void;
}) {
  const number = whatsAppNumber(request.contactPhone);
  return (
    <li className="space-y-2 px-4 py-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold">
          {visitTitle({ customerName: request.customerName, siteName: request.site?.name })}
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">
          {shortDateTime(request.createdAt)}
        </p>
      </div>
      <p className="break-words whitespace-pre-wrap">{request.text}</p>
      <p className="text-xs text-muted-foreground">
        {[
          request.equipmentLabel,
          `${request.contactName}, ${request.contactPhone}`,
          request.linkLabel ? `pelo link de ${request.linkLabel}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {request.order ? (
        <p>
          <Link
            to="/engenharia/ordens-servico/$orderId"
            params={{ orderId: request.order._id }}
            className="font-medium text-primary hover:underline"
          >
            {formatServiceOrderNumber(request.order.number)}
          </Link>
          {` · ${SERVICE_ORDER_STATUS_LABELS[request.order.status]}, ${shortDateTime(request.order.date)}`}
        </p>
      ) : null}
      {request.reply ? (
        <p className="rounded-lg bg-muted px-3 py-2 whitespace-pre-wrap">
          <span className="font-medium">{request.handledByName ?? "Resposta"}: </span>
          {request.reply}
        </p>
      ) : null}
      {onSchedule && onClose ? (
        <div className="flex flex-wrap gap-2 pt-1">
          <Button size="sm" onClick={onSchedule}>
            Agendar visita
          </Button>
          <Button size="sm" variant="outline" onClick={onClose}>
            Responder e encerrar
          </Button>
          {number ? (
            <a
              href={whatsAppUrl(
                number,
                `Olá, ${request.contactName}! Aqui é da RLP Engenharia, sobre o seu pedido: "${request.text}"`
              )}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ size: "sm", variant: "ghost" })}
            >
              Falar no WhatsApp
            </a>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** Pedidos que os clientes fizeram nas páginas deles. */
export function CustomerRequestsList({
  open,
  handled,
  canWrite,
}: {
  open: CustomerRequestRow[];
  handled: CustomerRequestRow[];
  canWrite: boolean;
}) {
  const scheduleVisit = useMutation(api.customerLinks.scheduleVisit);
  const [scheduling, setScheduling] = useState<CustomerRequestRow | null>(null);
  const [closing, setClosing] = useState<CustomerRequestRow | null>(null);
  return (
    <div className="space-y-6">
      {open.length === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState icon={<CircleCheck />} title="Nenhum pedido à espera" />
        </div>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {open.map((request) => (
            <RequestRow
              key={request._id}
              request={request}
              onSchedule={canWrite ? () => setScheduling(request) : undefined}
              onClose={canWrite ? () => setClosing(request) : undefined}
            />
          ))}
        </ul>
      )}
      {handled.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Já atendidos</h2>
          <ul className="divide-y rounded-xl border bg-card">
            {handled.map((request) => (
              <RequestRow key={request._id} request={request} />
            ))}
          </ul>
        </section>
      ) : null}

      {scheduling ? (
        <ServiceOrderFormDialog
          key={scheduling._id}
          initial={{
            type: "call",
            customer: {
              _id: scheduling.customerId,
              name: scheduling.customerName,
              address: scheduling.site?.address ?? scheduling.customerAddress ?? undefined,
            },
            siteId: scheduling.site?._id,
            description: requestDescription(scheduling),
          }}
          onCreate={(fields) =>
            scheduleVisit({
              ...fields,
              requestId: scheduling._id,
            })
          }
          onClose={() => setScheduling(null)}
        />
      ) : null}
      {closing ? (
        <CloseRequestDialog
          key={closing._id}
          request={closing}
          onClose={() => setClosing(null)}
        />
      ) : null}
    </div>
  );
}
