import {
  formatServiceOrderNumber,
  SERVICE_ORDER_STATUS_LABELS,
  SERVICE_ORDER_TYPE_LABELS,
} from "@rlpapp/shared/manutencao/serviceOrders";
import { distinctSiteName } from "@rlpapp/shared/manutencao/sites";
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
import {
  SERVICE_ORDER_STATUS_VARIANT,
  shortDateTime,
  visitDuration,
  type ServiceOrderRow,
} from "@/lib/engenharia/service-orders";

export function ServiceOrdersTable({
  orders,
  showPending = false,
}: {
  orders: ServiceOrderRow[];
  /** Mostra o que ficou pendente no lugar do tempo no cliente. */
  showPending?: boolean;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>OS</TableHead>
            <TableHead>Cliente</TableHead>
            <TableHead>Tipo</TableHead>
            <TableHead>Técnico</TableHead>
            <TableHead>Data</TableHead>
            <TableHead>{showPending ? "O que ficou pendente" : "No cliente"}</TableHead>
            <TableHead>Situação</TableHead>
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
              <TableCell className="max-w-64">
                <span className="block truncate font-medium">{order.customerName}</span>
                {order.customerId === null ? (
                  <span className="block text-xs text-amber-700">Cliente sem cadastro</span>
                ) : order.address || distinctSiteName(order) ? (
                  <span className="block truncate text-xs text-muted-foreground">
                    {[distinctSiteName(order), order.address].filter(Boolean).join(" · ")}
                  </span>
                ) : null}
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {SERVICE_ORDER_TYPE_LABELS[order.type]}
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {order.technicianName ?? <span className="text-amber-700">Sem técnico</span>}
              </TableCell>
              <TableCell className="whitespace-nowrap tabular-nums">
                {shortDateTime(order.date)}
              </TableCell>
              <TableCell className={showPending ? "min-w-56" : "whitespace-nowrap tabular-nums"}>
                {showPending
                  ? order.pendingNote
                  : order.checkIn && order.checkOut
                    ? visitDuration(order.checkIn.at, order.checkOut.at)
                    : "–"}
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap gap-1">
                  <Badge variant={SERVICE_ORDER_STATUS_VARIANT[order.status]}>
                    {SERVICE_ORDER_STATUS_LABELS[order.status]}
                  </Badge>
                  {order.pendingOpen && !showPending ? (
                    <Badge variant="danger">Pendência</Badge>
                  ) : null}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
