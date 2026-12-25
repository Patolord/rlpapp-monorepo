import { formatCurrency, formatDate } from "@rlpapp/shared/formatters";
import {
  formatRepairQuoteNumber,
  REPAIR_QUOTE_STATUS_LABELS,
} from "@rlpapp/shared/manutencao/repairQuotes";
import { Link } from "@tanstack/react-router";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { customerQuoteStatus, type CustomerPage } from "@/lib/engenharia/customer-page";
import { REPAIR_QUOTE_STATUS_VARIANT } from "@/lib/engenharia/repair-quotes";

/** Orçamentos de reparo enviados ao cliente. A aprovação é na página do próprio orçamento. */
export function QuotesTab({ page }: { page: CustomerPage }) {
  const now = Date.now();
  // Com um local só, o nome dele já está no título da página.
  const showPlace = page.sites.length !== 1;
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {page.quotes.map((quote) => {
        const status = customerQuoteStatus(quote, now);
        const waiting = status === "sent";
        return (
          <li
            key={quote.token}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 text-sm"
          >
            <div className="min-w-0 flex-1 basis-60 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold tabular-nums">
                  {formatCurrency(quote.totalCents)}
                </span>
                <Badge variant={REPAIR_QUOTE_STATUS_VARIANT[status]}>
                  {waiting ? "Aguardando você" : REPAIR_QUOTE_STATUS_LABELS[status]}
                </Badge>
              </div>
              <p className="break-words whitespace-pre-wrap">{quote.problem}</p>
              <p className="text-muted-foreground">
                {[
                  formatRepairQuoteNumber(quote.number),
                  showPlace ? quote.place : null,
                  quote.sentAt ? `enviado em ${formatDate(quote.sentAt)}` : null,
                  waiting && quote.validUntil ? `vale até ${formatDate(quote.validUntil)}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <Link
              to="/orcamento/$token"
              params={{ token: quote.token }}
              className={buttonVariants({ variant: waiting ? "default" : "outline", size: "sm" })}
            >
              {waiting ? "Ver e responder" : "Ver orçamento"}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
