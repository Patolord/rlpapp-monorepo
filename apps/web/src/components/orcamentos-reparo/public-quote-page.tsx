import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatCurrency, formatDate } from "@rlpapp/shared/formatters";
import {
  formatRepairQuoteNumber,
  isQuoteExpired,
  quoteTotalCents,
} from "@rlpapp/shared/manutencao/repairQuotes";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { useMutation, useQuery } from "convex/react";
import { CircleCheck, Printer } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { WhatsAppContactButton } from "@/components/whatsapp-contact-button";
import type { PublicRepairQuote } from "@/lib/engenharia/repair-quotes";
import { getErrorMessage } from "@/lib/errors";

import { QuoteDocument } from "./quote-document";

/** O orçamento de reparo aberto pelo link, sem login: o cliente lê, aprova ou recusa. */
export function PublicQuotePage({ token }: { token: string }) {
  const quote = useQuery(api.repairQuotes.open, { token });
  return (
    <div className="min-h-screen bg-background print:bg-white">
      <header className="border-b bg-card print:hidden">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <img src="/logo.jpg" alt="" className="size-10 rounded-lg object-cover" />
            <p className="text-sm font-semibold">RLP Engenharia</p>
          </div>
          {quote ? (
            <Button variant="outline" onClick={() => window.print()}>
              <Printer />
              Imprimir ou PDF
            </Button>
          ) : null}
        </div>
      </header>
      <main className="mx-auto max-w-2xl space-y-4 px-4 py-6 print:p-0">
        {quote === undefined ? (
          <LoadingState />
        ) : quote === null ? (
          <EmptyState
            title="Este orçamento não está disponível"
            description="O link pode ter sido trocado por outro. Fale com a RLP Engenharia."
          />
        ) : (
          <>
            {quote.decision ? <Decided quote={quote} decision={quote.decision} /> : null}
            <QuoteDocument quote={quote} />
            {quote.decision ? null : <Answer token={token} quote={quote} />}
          </>
        )}
        {quote === undefined ? null : (
          <div className="flex justify-center print:hidden">
            <WhatsAppContactButton
              prefilledText={
                quote
                  ? `Olá! Tenho uma dúvida sobre o orçamento ${formatRepairQuoteNumber(quote.number)}.`
                  : undefined
              }
            >
              Tirar uma dúvida no WhatsApp
            </WhatsAppContactButton>
          </div>
        )}
      </main>
    </div>
  );
}

function Decided({
  quote,
  decision,
}: {
  quote: PublicRepairQuote;
  decision: NonNullable<PublicRepairQuote["decision"]>;
}) {
  return (
    <section role="status" className="flex gap-3 rounded-xl border bg-card p-4 text-sm">
      {decision.approved ? (
        <CircleCheck aria-hidden className="size-6 shrink-0 text-status-success" />
      ) : null}
      <div className="space-y-1">
        <p className="text-base font-semibold">
          {decision.approved ? "Reparo aprovado" : "Orçamento recusado"}
        </p>
        <p className="text-muted-foreground">
          Respondido por {decision.name} em {formatDate(decision.at)}.{" "}
          {decision.approved
            ? `Vamos falar com você para marcar o dia do reparo de ${formatCurrency(quoteTotalCents(quote.items))}.`
            : "Se mudar de ideia, fale com a gente."}
        </p>
      </div>
    </section>
  );
}

function Answer({ token, quote }: { token: string; quote: PublicRepairQuote }) {
  const decide = useMutation(api.repairQuotes.decide);
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [declining, setDeclining] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openedAt] = useState(() => Date.now());

  if (isQuoteExpired(quote.validUntil, openedAt)) {
    return (
      <section className="rounded-xl border bg-card p-4 text-sm print:hidden">
        <p className="text-base font-semibold">Este orçamento venceu</p>
        <p className="text-muted-foreground">
          Fale com a RLP Engenharia para receber um com o preço de hoje.
        </p>
      </section>
    );
  }

  async function send(approved: boolean) {
    if (name.trim().length < 2) {
      setError("Escreva seu nome para responder.");
      return;
    }
    setSending(true);
    setError(null);
    try {
      await decide({
        token,
        revision: quote.revision,
        approved,
        name,
        reason: approved ? undefined : reason,
      });
    } catch (cause) {
      setError(getErrorMessage(cause, "Não foi possível enviar sua resposta. Tente de novo."));
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border bg-card p-4 print:hidden">
      <div className="space-y-2">
        <Label htmlFor="quote-name">Seu nome</Label>
        <Input
          id="quote-name"
          value={name}
          maxLength={80}
          autoComplete="name"
          className="h-11 text-base"
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      {declining ? (
        <div className="space-y-2">
          <Label htmlFor="quote-reason">O que pesou na decisão? (opcional)</Label>
          <Textarea
            id="quote-reason"
            rows={3}
            value={reason}
            maxLength={1000}
            className="text-base"
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {declining ? (
        <div className="flex flex-col gap-2 sm:flex-row-reverse">
          <Button
            variant="destructive"
            className="h-12 text-base sm:flex-1"
            disabled={sending}
            onClick={() => void send(false)}
          >
            Recusar orçamento
          </Button>
          <Button
            variant="outline"
            className="h-12 text-base sm:flex-1"
            disabled={sending}
            onClick={() => setDeclining(false)}
          >
            Voltar
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row-reverse">
          <Button
            className="h-12 text-base sm:flex-1"
            disabled={sending}
            onClick={() => void send(true)}
          >
            Aprovar por {formatCurrency(quoteTotalCents(quote.items))}
          </Button>
          <Button
            variant="outline"
            className="h-12 text-base"
            disabled={sending}
            onClick={() => setDeclining(true)}
          >
            Não quero agora
          </Button>
        </div>
      )}
    </section>
  );
}
