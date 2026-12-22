import { clockTime } from "@/lib/engenharia/service-orders";
import { VISIT_COLOR, type VisitPin } from "@/lib/mapa/visits";

import { PanelSection } from "./panel-section";

/** "no cliente desde 09:10" ou "das 09:10 às 10:05". */
export function visitTimes(visit: VisitPin): string {
  return visit.checkOutAt === null
    ? `No cliente desde ${clockTime(visit.checkInAt)}`
    : `Das ${clockTime(visit.checkInAt)} às ${clockTime(visit.checkOutAt)}`;
}

/** Check-ins de hoje nas ordens de serviço; clicar leva o mapa até lá. */
export function VisitSection({
  visits,
  onFocus,
}: {
  /** `undefined` enquanto carrega. */
  visits: VisitPin[] | undefined;
  onFocus: (visit: VisitPin) => void;
}) {
  return (
    <PanelSection title="Check-ins de hoje" count={visits?.length ?? 0}>
      {visits === undefined ? (
        <p className="px-3 pb-3 text-sm text-muted-foreground">Carregando os check-ins…</p>
      ) : visits.length === 0 ? (
        <p className="px-3 pb-3 text-sm text-muted-foreground">Nenhum check-in de OS hoje.</p>
      ) : (
        <ul className="pb-1">
          {visits.map((visit) => (
            <li key={visit.orderId}>
              <button
                type="button"
                onClick={() => onFocus(visit)}
                className="flex w-full items-start gap-2.5 px-3 py-2 text-left transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
              >
                <span
                  className="mt-1.5 size-2.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor: VISIT_COLOR,
                    opacity: visit.checkOutAt === null ? 1 : 0.5,
                  }}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{visit.customerName}</span>
                  <span className="block truncate text-xs tabular-nums text-muted-foreground">
                    {visit.technicianName ?? "Sem técnico"} · {visitTimes(visit)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </PanelSection>
  );
}
