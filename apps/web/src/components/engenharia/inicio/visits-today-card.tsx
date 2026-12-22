import {
  SERVICE_ORDER_STATUS_LABELS,
  type ServiceOrderStatus,
} from "@rlpapp/shared/manutencao/serviceOrders";
import { Link } from "@tanstack/react-router";

import { DashboardCardTitle, cardCls } from "@/components/dashboard/dashboard-card";
import { Skeleton } from "@/components/ui/skeleton";
import { visitsByTechnician } from "@/lib/engenharia/engineering-home";
import { clockTime, type ServiceOrderRow } from "@/lib/engenharia/service-orders";
import { cn } from "@/lib/utils";

const STATUS_DOT: Record<ServiceOrderStatus, string> = {
  scheduled: "bg-slate-300",
  in_progress: "bg-primary",
  completed: "bg-emerald-600",
  canceled: "bg-slate-200",
};

function visitTime(visit: ServiceOrderRow): string {
  if (visit.checkIn) return clockTime(visit.checkIn.at);
  return visit.scheduledFor === null ? "Sem hora" : clockTime(visit.scheduledFor);
}

/** As visitas de manutenção de hoje, um técnico por bloco, na ordem do dia. */
export function VisitsTodayCard({ orders }: { orders: ServiceOrderRow[] | undefined }) {
  const technicians = visitsByTechnician(orders ?? []);
  return (
    <section className={`${cardCls} p-6`}>
      <DashboardCardTitle
        title="Visitas de manutenção hoje"
        action={
          <Link
            to="/engenharia/ordens-servico"
            className="text-sm font-medium text-primary hover:underline"
          >
            Abrir a agenda
          </Link>
        }
      />
      {orders === undefined ? (
        <Skeleton className="mt-4 h-48" />
      ) : technicians.length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-500">Nenhuma visita marcada para hoje.</p>
      ) : (
        <div className="mt-4 space-y-5">
          {technicians.map((technician) => (
            <div key={technician.technicianId ?? "none"}>
              <h3
                className={cn(
                  "text-sm font-semibold",
                  technician.technicianId ? "text-slate-900" : "text-amber-700"
                )}
              >
                {technician.name}
              </h3>
              <ul className="mt-1">
                {technician.visits.map((visit) => (
                  <li key={visit._id}>
                    <Link
                      to="/engenharia/ordens-servico/$orderId"
                      params={{ orderId: visit._id }}
                      className="flex items-center gap-3 rounded-md py-1.5 text-sm hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <span className="w-16 shrink-0 text-xs text-slate-500 tabular-nums">
                        {visitTime(visit)}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-slate-700">
                        {visit.customerName}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-slate-600">
                        <span className={cn("size-2 rounded-full", STATUS_DOT[visit.status])} />
                        {SERVICE_ORDER_STATUS_LABELS[visit.status]}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
