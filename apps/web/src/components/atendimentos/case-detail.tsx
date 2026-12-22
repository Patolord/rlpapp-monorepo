import { api } from "@rlpapp/backend/convex/_generated/api";
import {
  formatServiceOrderNumber,
  SERVICE_ORDER_STATUS_LABELS,
} from "@rlpapp/shared/manutencao/serviceOrders";
import { isCaseOverdue, WHATSAPP_CASE_EVENT_LABELS } from "@rlpapp/shared/whatsapp/cases";
import { Link } from "@tanstack/react-router";
import { useAction } from "convex/react";
import { ArrowRightLeft, CheckCheck, Mail, MessageSquare, Pencil, RotateCcw, Wrench } from "lucide-react";
import { useState } from "react";

import { ServiceOrderFormDialog } from "@/components/ordens-servico/service-order-form-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";
import { dueLabel } from "@/lib/atendimentos/case-time";
import { shortDateTime } from "@/lib/engenharia/service-orders";
import { cn } from "@/lib/utils";

import {
  type CaseDetailData,
  CloseCaseDialog,
  EditCaseDialog,
  EmailCaseDialog,
  ReopenCaseDialog,
  TransferCaseDialog,
} from "./case-dialogs";

type OpenDialog = "edit" | "transfer" | "close" | "reopen" | "email" | "order";

export function CaseDueBadge({
  row,
}: {
  row: { status: "open" | "closed"; dueAt: number };
}) {
  if (row.status === "closed") return <Badge variant="muted">Encerrado</Badge>;
  const now = Date.now();
  return (
    <Badge variant={isCaseOverdue(row, now) ? "destructive" : "info"}>
      {dueLabel(row.dueAt, now)}
    </Badge>
  );
}

/** O atendimento e o que se faz com ele, na fila e no painel da conversa. */
export function CaseDetail({
  detail,
  attendsLine,
  notifyBlocked,
  onChanged = () => {},
  onOpenConversation,
}: {
  detail: CaseDetailData;
  /** A pessoa atende a linha em que o pedido chegou. */
  attendsLine: boolean;
  notifyBlocked: string | null;
  onChanged?: () => void;
  onOpenConversation?: () => void;
}) {
  const canWrite = useCan("atendimentos.write");
  const canOrder = useCan("ordens.write");
  const canSeeOrders = useCan("ordens.read");
  const createOrder = useAction(api.whatsappCases.createServiceOrder);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const isOpen = detail.status === "open";
  const order = detail.serviceOrder;
  // A resolução atual já aparece no topo; as de antes de uma reabertura só existem no histórico.
  const shownResolution = detail.resolution
    ? detail.events.find((event) => event.kind === "closed")?._id
    : undefined;
  const props = { detail, onDone: onChanged, onClose: () => setDialog(null) };
  const orderLabel = order
    ? `${formatServiceOrderNumber(order.number)} · ${SERVICE_ORDER_STATUS_LABELS[order.status]}`
    : null;

  return (
    <div className="space-y-4 text-sm [overflow-wrap:anywhere]">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[13px] font-medium text-slate-600">{detail.protocol}</span>
          <CaseDueBadge row={detail} />
        </div>
        <h3 className="text-lg leading-snug font-semibold text-slate-900">{detail.subject}</h3>
        {detail.summary ? (
          <p className="whitespace-pre-wrap text-slate-700">{detail.summary}</p>
        ) : null}
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
        <Row label="Responsável">{detail.assigneeName}</Row>
        <Row label="Prazo">{shortDateTime(detail.dueAt)}</Row>
        <Row label="Contato">
          {[detail.contactName, detail.contactPhone].filter(Boolean).join(" · ") || "Sem nome"}
        </Row>
        {detail.customerName ? <Row label="Cliente">{detail.customerName}</Row> : null}
        {detail.projectName ? <Row label="Obra">{detail.projectName}</Row> : null}
        {order ? (
          <Row label="Visita">
            {canSeeOrders ? (
              <Link
                to="/engenharia/ordens-servico/$orderId"
                params={{ orderId: order._id }}
                className="font-medium text-primary hover:underline"
              >
                {orderLabel}
              </Link>
            ) : (
              orderLabel
            )}
          </Row>
        ) : null}
      </dl>

      {detail.resolution ? (
        <div className="rounded-lg bg-emerald-50 px-3 py-2.5 text-emerald-950">
          <p className="text-xs font-medium">O que foi resolvido</p>
          <p className="mt-0.5 whitespace-pre-wrap">{detail.resolution}</p>
        </div>
      ) : null}

      {canWrite || onOpenConversation ? (
        <div className="flex flex-wrap gap-2">
          {canWrite && isOpen ? (
            <>
              <Button size="sm" onClick={() => setDialog("close")}>
                <CheckCheck /> Encerrar
              </Button>
              <Button size="sm" variant="outline" onClick={() => setDialog("transfer")}>
                <ArrowRightLeft /> Passar para outra pessoa
              </Button>
              {canOrder && (!order || order.status === "canceled") ? (
                <Button size="sm" variant="outline" onClick={() => setDialog("order")}>
                  <Wrench /> Gerar OS
                </Button>
              ) : null}
              <Button size="sm" variant="outline" onClick={() => setDialog("edit")}>
                <Pencil /> Alterar
              </Button>
            </>
          ) : null}
          {canWrite && !isOpen ? (
            <Button size="sm" variant="outline" onClick={() => setDialog("reopen")}>
              <RotateCcw /> Reabrir
            </Button>
          ) : null}
          {canWrite && attendsLine ? (
            <Button size="sm" variant="outline" onClick={() => setDialog("email")}>
              <Mail /> Registrar por email
            </Button>
          ) : null}
          {onOpenConversation ? (
            <Button size="sm" variant="outline" onClick={onOpenConversation}>
              <MessageSquare /> Ver conversa
            </Button>
          ) : null}
        </div>
      ) : null}

      <section>
        <h4 className="text-xs font-medium text-slate-500">Histórico</h4>
        <ol className="mt-2 space-y-3 border-l border-slate-200 pl-4">
          {detail.events.map((event, index) => (
            <li key={event._id} className="relative">
              <span
                className={cn(
                  "absolute top-1.5 -left-[20.5px] size-2 rounded-full",
                  index === 0 ? "bg-primary" : "bg-slate-300"
                )}
              />
              <p className="font-medium text-slate-900">
                {WHATSAPP_CASE_EVENT_LABELS[event.kind]}
              </p>
              <p className="text-xs text-slate-500">
                {event.userName}
                {event.toUserName ? ` para ${event.toUserName}` : ""} ·{" "}
                {shortDateTime(event.createdAt)}
              </p>
              {event.note && event._id !== shownResolution ? (
                <p className="mt-1 whitespace-pre-wrap text-slate-700">
                  {event.kind === "emailed" ? `Para ${event.note}` : event.note}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      </section>

      {dialog === "edit" ? <EditCaseDialog {...props} /> : null}
      {dialog === "transfer" ? <TransferCaseDialog {...props} /> : null}
      {dialog === "close" ? <CloseCaseDialog {...props} attendsLine={attendsLine} notifyBlocked={notifyBlocked} /> : null}
      {dialog === "reopen" ? <ReopenCaseDialog {...props} /> : null}
      {dialog === "email" ? <EmailCaseDialog {...props} /> : null}
      {dialog === "order" ? (
        <ServiceOrderFormDialog
          initial={{
            type: "call",
            customer: detail.customer,
            description: [detail.subject, detail.summary].filter(Boolean).join("\n").slice(0, 2000),
          }}
          onCreate={async (fields) => {
            await createOrder({ caseId: detail._id, ...fields });
            onChanged();
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-slate-900">{children}</dd>
    </>
  );
}
