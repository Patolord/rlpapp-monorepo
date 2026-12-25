import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatCurrency } from "@rlpapp/shared/formatters";
import { useMutation } from "convex/react";
import { Check, Send, Undo2 } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { RepairQuoteDetail } from "@/lib/engenharia/repair-quotes";
import { shortDateTime } from "@/lib/engenharia/service-orders";
import { runWithToast } from "@/lib/errors";

import { QuoteMargin } from "./quote-margin";

/** O que a diretoria ou a engenharia pediu para mudar. */
export function ReturnedNote({ returned }: { returned: RepairQuoteDetail["returned"] }) {
  if (!returned) return null;
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-neutral-900">
      <p className="font-medium">
        {returned.byName} devolveu em {shortDateTime(returned.at)}
      </p>
      <p className="whitespace-pre-wrap">{returned.note}</p>
    </div>
  );
}

/** Antes de ir ao cliente: a decisão de quem aprova e, depois dela, o envio. */
export function QuoteClearance({
  quote,
  canClear,
  canSend,
  onSend,
}: {
  quote: RepairQuoteDetail;
  canClear: boolean;
  canSend: boolean;
  onSend: () => void;
}) {
  const clear = useMutation(api.repairQuotes.clear);
  const sendBack = useMutation(api.repairQuotes.sendBack);
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { cleared, submitted, costs } = quote;
  const version = { quoteId: quote._id, revision: quote.revision };

  async function run(action: () => Promise<unknown>, success: string) {
    setSaving(true);
    await runWithToast(action, success, "Não foi possível registrar a decisão");
    setSaving(false);
  }

  if (cleared) {
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 text-sm">
        <p>
          <strong>Aprovado para envio</strong> por {cleared.byName} em {shortDateTime(cleared.at)}.
          Se alguém alterar, precisa de nova aprovação.
        </p>
        {canSend ? (
          <Button onClick={onSend}>
            <Send />
            Enviar ao cliente
          </Button>
        ) : null}
      </section>
    );
  }
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 text-sm">
      {submitted ? (
        <p>
          <strong>Esperando a diretoria ou a engenharia.</strong> Pedido por {submitted.byName} em{" "}
          {shortDateTime(submitted.at)}. O cliente terá {quote.validDays} dias para responder.
        </p>
      ) : null}
      {costs ? (
        <div className="space-y-1 rounded-lg bg-muted/50 p-3">
          <p className="flex flex-wrap gap-x-4 text-muted-foreground tabular-nums">
            <span>Custo previsto:</span>
            <span>material {formatCurrency(costs.materialCents)}</span>
            <span>mão de obra {formatCurrency(costs.laborCents)}</span>
            <span>outros {formatCurrency(costs.otherCents)}</span>
          </p>
          <QuoteMargin priceCents={quote.totalCents} costs={costs} />
        </div>
      ) : canClear ? (
        <p className="text-muted-foreground">Ninguém informou o custo previsto.</p>
      ) : null}
      {canClear && note !== null ? (
        <div className="space-y-2">
          <Label htmlFor="quote-return-note">O que precisa mudar</Label>
          <Textarea
            id="quote-return-note"
            rows={2}
            maxLength={1000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      ) : null}
      {canClear ? (
        <div className="flex flex-wrap justify-end gap-2">
          {note === null ? (
            <>
              <Button variant="outline" disabled={saving} onClick={() => setNote("")}>
                <Undo2 />
                Devolver
              </Button>
              <Button
                disabled={saving}
                onClick={() => void run(() => clear(version), "Aprovado: já pode ir ao cliente")}
              >
                <Check />
                Aprovar para envio
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={saving} onClick={() => setNote(null)}>
                Cancelar
              </Button>
              <Button
                disabled={saving || !note.trim()}
                onClick={() =>
                  void run(() => sendBack({ ...version, note }), "Devolvido para ajuste")
                }
              >
                <Undo2 />
                Devolver para ajuste
              </Button>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
