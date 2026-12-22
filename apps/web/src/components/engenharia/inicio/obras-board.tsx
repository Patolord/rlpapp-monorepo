import { Link } from "@tanstack/react-router";

import { DashboardCardTitle, ViewAllLink, cardCls } from "@/components/dashboard/dashboard-card";
import { Skeleton } from "@/components/ui/skeleton";
import type { CrewInService } from "@/hooks/use-crew-in-service";
import { deadlineLabel, type ObraRow } from "@/lib/engenharia/engineering-home";
import { obraLinkSlug } from "@/lib/engenharia/obra-paths";
import { cn } from "@/lib/utils";

import { TeamAvatars } from "./team-avatars";

const MAX_ROWS = 8;

/** Obras em andamento, as mais apertadas primeiro: avanço, prazo e quem está nelas. */
export function ObrasBoard({
  rows,
  crew,
}: {
  rows: ObraRow[] | undefined;
  crew: CrewInService;
}) {
  return (
    <section className={`${cardCls} p-6`}>
      <DashboardCardTitle
        title="Obras em andamento"
        action={
          <ViewAllLink
            label={rows && rows.length > MAX_ROWS ? `Ver as ${rows.length} obras` : "Ver todas"}
          />
        }
      />
      {rows === undefined ? (
        <Skeleton className="mt-4 h-72" />
      ) : rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-500">Nenhuma obra em andamento.</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100">
          {rows.slice(0, MAX_ROWS).map((row) => (
            <li key={row.obra._id}>
              <Link
                to="/engenharia/obras/$obraSlug"
                params={{ obraSlug: obraLinkSlug(row.obra) }}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 rounded-md py-3 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:grid-cols-[minmax(0,1.3fr)_minmax(8rem,1fr)_6.5rem_6.5rem]"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-slate-900">
                    {row.obra.name}
                  </span>
                  <span className="block truncate text-xs text-slate-500">
                    {row.obra.customerName ?? row.obra.address ?? "Sem cliente"}
                  </span>
                </span>
                <span className="order-last col-span-2 flex items-center gap-3 sm:order-none sm:col-span-1">
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <span
                      className={cn(
                        "block h-full rounded-full",
                        row.late ? "bg-red-600" : "bg-primary"
                      )}
                      style={{ width: `${row.percent ?? 0}%` }}
                    />
                  </span>
                  <span className="w-10 text-right text-xs font-medium text-slate-700 tabular-nums">
                    {row.percent === null ? "–" : `${row.percent}%`}
                  </span>
                </span>
                <span
                  className={cn(
                    "hidden text-xs sm:block",
                    row.late ? "font-medium text-red-600" : "text-slate-600"
                  )}
                >
                  {deadlineLabel(row)}
                </span>
                <TeamAvatars team={row.team} obraId={row.obra._id} crew={crew} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
