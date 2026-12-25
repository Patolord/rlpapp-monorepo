import { formatCurrency, formatDate } from "@rlpapp/shared/formatters";
import { repairQuoteName } from "@rlpapp/shared/manutencao/repairQuotes";
import { Link } from "@tanstack/react-router";

import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { RepairQueue, RepairQuoteRow } from "@/lib/engenharia/repair-quotes";

import { QuoteBadge } from "./quote-badge";

/** A data que interessa em cada fila. */
function dateFor(queue: RepairQueue, quote: RepairQuoteRow): { label: string; at: number | null } {
  if (queue === "para-aprovar") return { label: "Pedido em", at: quote.submittedAt };
  if (queue === "para-enviar") return { label: "Liberado em", at: quote.clearedAt };
  if (queue === "aguardando") return { label: "Enviado em", at: quote.sentAt };
  if (queue === "aprovados") return { label: "Aprovado em", at: quote.decidedAt };
  return { label: "Aberto em", at: quote.createdAt };
}

export function RepairQuotesTable({
  quotes,
  queue,
  now,
}: {
  quotes: RepairQuoteRow[];
  queue: RepairQueue;
  now: number;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Orçamento</TableHead>
            <TableHead>Cliente</TableHead>
            <TableHead>Problema ou serviço</TableHead>
            <TableHead>{quotes[0] ? dateFor(queue, quotes[0]).label : null}</TableHead>
            <TableHead className="text-right">Total</TableHead>
            <TableHead>Situação</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {quotes.map((quote) => {
            const { at } = dateFor(queue, quote);
            return (
              <TableRow key={quote._id}>
                <TableCell className="whitespace-nowrap">
                  <Link
                    to="/engenharia/orcamentos-reparo/$quoteId"
                    params={{ quoteId: quote._id }}
                    className="font-medium tabular-nums text-primary hover:underline"
                  >
                    {repairQuoteName(quote)}
                  </Link>
                </TableCell>
                <TableCell className="max-w-56">
                  <span className="block truncate font-medium">{quote.customerName}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {quote.address}
                  </span>
                </TableCell>
                <TableCell className="min-w-64 max-w-md">
                  <span className="line-clamp-2">{quote.problem || quote.service || "Sem descrição"}</span>
                </TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">
                  {at ? formatDate(at) : "–"}
                </TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">
                  {quote.totalCents > 0 ? (
                    formatCurrency(quote.totalCents)
                  ) : (
                    <span className="text-muted-foreground">Sem preço</span>
                  )}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {quote.stopped && ["a-preparar", "para-aprovar", "para-enviar"].includes(queue) ? (
                      <Badge variant="danger">Parado</Badge>
                    ) : null}
                    <QuoteBadge quote={quote} now={now} />
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
