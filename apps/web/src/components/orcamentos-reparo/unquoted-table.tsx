import { formatDate } from "@rlpapp/shared/formatters";
import { formatServiceOrderNumber } from "@rlpapp/shared/manutencao/serviceOrders";
import { Link } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ServiceOrderRow } from "@/lib/engenharia/service-orders";

import { useCreateQuote } from "./use-create-quote";

/** Visitas que terminaram com pendência e ninguém orçou: cada uma pode ser um reparo a vender. */
export function UnquotedTable({
  orders,
  canWrite,
}: {
  orders: ServiceOrderRow[];
  canWrite: boolean;
}) {
  const createQuote = useCreateQuote();
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>OS</TableHead>
            <TableHead>Cliente</TableHead>
            <TableHead>O que ficou pendente</TableHead>
            <TableHead>Visita</TableHead>
            {canWrite ? <TableHead /> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {orders.map((order) => (
            <TableRow key={order._id}>
              <TableCell className="whitespace-nowrap">
                <Link
                  to="/engenharia/ordens-servico/$orderId"
                  params={{ orderId: order._id }}
                  className="font-medium tabular-nums text-primary hover:underline"
                >
                  {formatServiceOrderNumber(order.number)}
                </Link>
              </TableCell>
              <TableCell className="max-w-56 truncate font-medium">{order.customerName}</TableCell>
              <TableCell className="min-w-64">{order.pendingNote}</TableCell>
              <TableCell className="whitespace-nowrap tabular-nums">
                {formatDate(order.date)}
              </TableCell>
              {canWrite ? (
                <TableCell className="text-right">
                  <Button size="sm" variant="outline" onClick={() => void createQuote(order._id)}>
                    Fazer orçamento
                  </Button>
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
