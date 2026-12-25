import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatCurrency } from "@rlpapp/shared/formatters";
import { formatRepairQuoteNumber } from "@rlpapp/shared/manutencao/repairQuotes";
import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { HandCoins } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";

import { QuoteBadge } from "./quote-badge";
import { useCreateQuote } from "./use-create-quote";

/**
 * Os orçamentos de reparo que saíram da visita (ou o botão para fazer um) e, na
 * OS do reparo, o orçamento que o cliente aprovou.
 */
export function OrderRepairQuotes({
  orderId,
  canCreate,
}: {
  orderId: Id<"serviceOrders">;
  canCreate: boolean;
}) {
  const quotes = useQuery(api.repairQuotes.ofOrder, { orderId });
  const createQuote = useCreateQuote();
  const [now] = useState(() => Date.now());
  if (quotes === undefined) return null;
  const offersNew = canCreate && !quotes.some((quote) => quote.orderId === orderId);
  if (quotes.length === 0 && !offersNew) return null;
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <h2 className="text-base font-semibold">Orçamento de reparo</h2>
      {quotes.map((quote) => (
        <Link
          key={quote._id}
          to="/engenharia/orcamentos-reparo/$quoteId"
          params={{ quoteId: quote._id }}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-muted"
        >
          <span className="font-medium tabular-nums">{formatRepairQuoteNumber(quote.number)}</span>
          <span className="tabular-nums">
            {quote.totalCents > 0 ? formatCurrency(quote.totalCents) : "Sem preço"}
          </span>
          <QuoteBadge quote={quote} now={now} />
        </Link>
      ))}
      {offersNew ? (
        <>
          <p className="text-sm text-muted-foreground">
            O técnico achou algo a reparar? Faça o orçamento e o cliente aprova por um link.
          </p>
          <Button size="sm" variant="outline" onClick={() => void createQuote(orderId)}>
            <HandCoins />
            Fazer orçamento
          </Button>
        </>
      ) : null}
    </section>
  );
}
