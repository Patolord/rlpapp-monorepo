import {
  formatServiceOrderNumber,
  SERVICE_ORDER_TYPE_LABELS,
} from "@rlpapp/shared/manutencao/serviceOrders";
import { EmptyState } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { ChevronRight, ClipboardList } from "lucide-react";

import { visitDay, visitsByYear, type CustomerPage } from "@/lib/engenharia/customer-page";

const dayMonth = (timestamp: number) =>
  new Date(timestamp).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

function VisitSummary({
  visit,
  showPlace,
}: {
  visit: CustomerPage["visits"][number];
  showPlace: boolean;
}) {
  return (
    <>
      <span className="w-12 shrink-0 self-start font-semibold tabular-nums">
        {dayMonth(visit.date)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{SERVICE_ORDER_TYPE_LABELS[visit.type]}</span>
        <span className="block text-muted-foreground">
          {[
            showPlace ? visit.place : null,
            visit.technicianName,
            formatServiceOrderNumber(visit.number),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {visit.pendingNote ? (
          <span className="mt-1 block text-amber-800">Pendente: {visit.pendingNote}</span>
        ) : null}
      </span>
    </>
  );
}

export function VisitsTab({ token, page }: { token: string; page: CustomerPage }) {
  const { upcoming, visits, sites } = page;
  // Com um local só, o nome dele já está no título da página.
  const showPlace = sites.length !== 1;
  if (upcoming.length === 0 && visits.length === 0) {
    return (
      <div className="rounded-xl border bg-card">
        <EmptyState
          icon={<ClipboardList />}
          title="Nenhuma visita ainda"
          description="As visitas agendadas e os relatórios aparecem aqui."
        />
      </div>
    );
  }
  return (
    <div className="space-y-6">
      {upcoming.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Agendadas</h2>
          <ul className="divide-y rounded-xl border bg-card">
            {upcoming.map((visit) => (
              <li key={visit.number} className="px-4 py-3 text-sm">
                <p className="font-medium first-letter:uppercase">{visitDay(visit)}</p>
                <p className="text-muted-foreground">
                  {[SERVICE_ORDER_TYPE_LABELS[visit.type], showPlace ? visit.place : null]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {visitsByYear(visits).map(({ year, visits: inYear }) => (
        <section key={year} className="space-y-2">
          <h2 className="text-sm font-semibold">Realizadas em {year}</h2>
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {inYear.map((visit) => (
              <li key={visit._id}>
                {visit.hasReport ? (
                  <Link
                    to="/cliente/$token/visita/$orderId"
                    params={{ token, orderId: visit._id }}
                    className="flex items-center gap-4 px-4 py-3 text-sm outline-none hover:bg-muted focus-visible:bg-muted"
                  >
                    <VisitSummary visit={visit} showPlace={showPlace} />
                    <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <span className="sr-only">Abrir o relatório</span>
                  </Link>
                ) : (
                  <div className="flex items-center gap-4 px-4 py-3 text-sm">
                    <VisitSummary visit={visit} showPlace={showPlace} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
