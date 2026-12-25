import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatDate } from "@rlpapp/shared/formatters";
import {
  repairQuoteName,
  repairQuoteStatus,
} from "@rlpapp/shared/manutencao/repairQuotes";
import {
  formatServiceOrderNumber,
  SERVICE_ORDER_STATUS_LABELS,
} from "@rlpapp/shared/manutencao/serviceOrders";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { ArrowLeft, Pencil, PhoneCall, RotateCcw, Send } from "lucide-react";
import { useState } from "react";

import {
  SendToCustomerDialog,
  type CustomerDelivery,
} from "@/components/ordens-servico/send-to-customer-dialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";
import {
  repairQuoteMessage,
  repairQuoteUrl,
  type RepairQuoteDetail,
} from "@/lib/engenharia/repair-quotes";
import { shortDateTime } from "@/lib/engenharia/service-orders";
import { runWithToast } from "@/lib/errors";

import { QuoteClearance, ReturnedNote } from "./quote-clearance";
import { QuoteBadge } from "./quote-badge";
import { QuoteDocument } from "./quote-document";
import { QuoteEditor } from "./quote-editor";
import { RecordAnswerDialog } from "./record-answer-dialog";

function Outcome({ quote }: { quote: RepairQuoteDetail }) {
  const { sent, decision, repairOrder } = quote;
  if (!sent && !decision) return null;
  return (
    <section className="space-y-1 rounded-xl border bg-card p-4 text-sm">
      {sent ? (
        <p className="text-muted-foreground">
          Enviado por {sent.byName} em {shortDateTime(sent.at)}
          {sent.to ? `, para ${sent.to}` : null}
          {quote.validUntil ? `. Vale até ${formatDate(quote.validUntil)}` : null}.
        </p>
      ) : null}
      {decision ? (
        <p>
          <strong>{decision.approved ? "Aprovado" : "Recusado"}</strong> por {decision.name} em{" "}
          {shortDateTime(decision.at)},{" "}
          {decision.recordedByName ? `anotado por ${decision.recordedByName}` : "pelo link"}.
          {decision.reason ? ` Motivo: ${decision.reason}` : null}
        </p>
      ) : null}
      {repairOrder ? (
        <p>
          OS do reparo:{" "}
          <Link
            to="/engenharia/ordens-servico/$orderId"
            params={{ orderId: repairOrder._id }}
            className="font-medium text-primary hover:underline"
          >
            {formatServiceOrderNumber(repairOrder.number)}
          </Link>{" "}
          ({SERVICE_ORDER_STATUS_LABELS[repairOrder.status].toLowerCase()}). Marque o técnico e a
          data nela.
        </p>
      ) : null}
    </section>
  );
}

export function RepairQuotePage({ quoteId }: { quoteId: string }) {
  const id = quoteId as Id<"repairQuotes">;
  const quote = useQuery(api.repairQuotes.get, { quoteId: id });
  const createLink = useMutation(api.repairQuotes.createLink);
  const markSent = useMutation(api.repairQuotes.markSent);
  const reopen = useMutation(api.repairQuotes.reopen);
  const discard = useMutation(api.repairQuotes.discard);
  const canWrite = useCan("ordens.write");
  const canClear = useCan("ordens.orcamentos.aprovar");
  const [editing, setEditing] = useState(false);
  const [dialog, setDialog] = useState<"send" | "answer" | null>(null);
  const [now] = useState(() => Date.now());

  if (quote === undefined) return <LoadingState />;
  if (quote === null) return <EmptyState title="Orçamento de reparo não encontrado" />;

  const status = repairQuoteStatus(quote, now);
  const waiting = status === "sent" || status === "expired";
  const unsent = status === "draft" || status === "review" || status === "ready";
  const showEditor = canWrite && (status === "draft" || (unsent && editing));
  const closeDialog = () => setDialog(null);

  async function prepare() {
    const url = repairQuoteUrl(window.location.origin, await createLink({ quoteId: id }));
    return { url, message: repairQuoteMessage(quote!, url) };
  }

  async function handleSent({ channel, to }: CustomerDelivery) {
    const ok = await runWithToast(
      () => markSent({ quoteId: id, channel, to }),
      "Orçamento marcado como enviado",
      "Não foi possível marcar como enviado"
    );
    if (ok) closeDialog();
  }

  function handleReopen() {
    if (
      quote?.hasLink &&
      !window.confirm("Reabrir para alterar? O link que o cliente recebeu para de funcionar.")
    ) {
      return;
    }
    void runWithToast(
      () => reopen({ quoteId: id }),
      "Orçamento reaberto",
      "Não foi possível reabrir o orçamento"
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to="/engenharia/orcamentos-reparo"
            aria-label="Voltar para a lista"
            className={buttonVariants({ variant: "ghost", size: "icon" })}
          >
            <ArrowLeft />
          </Link>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold">{repairQuoteName(quote)}</h1>
              <QuoteBadge quote={quote} now={now} />
              {quote.stopped ? <Badge variant="danger">Equipamento parado</Badge> : null}
            </div>
            <p className="text-sm text-muted-foreground">
              {quote.customerName}
              {quote.visit && quote.orderId ? (
                <>
                  {" "}
                  · da visita{" "}
                  <Link
                    to="/engenharia/ordens-servico/$orderId"
                    params={{ orderId: quote.orderId }}
                    className="text-primary hover:underline"
                  >
                    {formatServiceOrderNumber(quote.visit.number)}
                  </Link>
                  {quote.visit.technicianName ? `, de ${quote.visit.technicianName}` : null}
                </>
              ) : (
                " · pedido do cliente, sem visita"
              )}
            </p>
          </div>
        </div>
        {canWrite ? (
          <div className="flex flex-wrap gap-2">
            {unsent && !showEditor ? (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <Pencil />
                Alterar
              </Button>
            ) : null}
            {unsent ? (
              <Button
                variant="ghost"
                onClick={() =>
                  void runWithToast(
                    () => discard({ quoteId: id }),
                    "Orçamento descartado",
                    "Não foi possível descartar o orçamento"
                  )
                }
              >
                Descartar
              </Button>
            ) : null}
            {waiting || status === "declined" || status === "discarded" ? (
              <Button variant="outline" onClick={handleReopen}>
                <RotateCcw />
                Reabrir
              </Button>
            ) : null}
            {waiting ? (
              <Button variant="outline" onClick={() => setDialog("answer")}>
                <PhoneCall />
                Cliente respondeu
              </Button>
            ) : null}
            {status === "sent" ? (
              <Button onClick={() => setDialog("send")}>
                <Send />
                Enviar de novo
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {quote.hasCustomer ? null : (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm">
          O técnico digitou o nome do cliente. Abra a OS da visita e vincule ao cadastro para poder
          enviar.
        </p>
      )}
      <Outcome quote={quote} />

      {status === "draft" ? <ReturnedNote returned={quote.returned} /> : null}

      {showEditor ? (
        // Reabrir ou outra pessoa salvar troca o ponto de partida só quando a tela é refeita.
        <QuoteEditor
          key={quote._id}
          quote={quote}
          canClear={canClear}
          onSubmitted={() => setEditing(false)}
          onCleared={() => {
            setEditing(false);
            setDialog("send");
          }}
        />
      ) : (
        <div className="max-w-2xl space-y-5">
          {unsent ? (
            <QuoteClearance
              quote={quote}
              canClear={canClear}
              canSend={canWrite}
              onSend={() => setDialog("send")}
            />
          ) : null}
          <QuoteDocument
            quote={{
              ...quote,
              visitAt: quote.visit?.at ?? null,
              photos: quote.photos.filter((photo) => quote.photoIds.includes(photo._id)),
            }}
          />
        </div>
      )}

      {dialog === "send" ? (
        <SendToCustomerDialog
          title="Enviar o orçamento ao cliente"
          subject={`Orçamento de reparo ${repairQuoteName(quote)} · RLP Engenharia`}
          delivery={quote}
          prepare={prepare}
          onSent={handleSent}
          onClose={closeDialog}
        />
      ) : null}
      {dialog === "answer" ? <RecordAnswerDialog quoteId={id} onClose={closeDialog} /> : null}
    </div>
  );
}
