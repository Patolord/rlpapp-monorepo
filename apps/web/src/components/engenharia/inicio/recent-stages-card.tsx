import { Link } from "@tanstack/react-router";

import { DashboardCardTitle, cardCls } from "@/components/dashboard/dashboard-card";
import { Skeleton } from "@/components/ui/skeleton";
import type { RecentStage } from "@/lib/engenharia/engineering-home";
import { shortDateTime } from "@/lib/engenharia/service-orders";

const MAX_ROWS = 6;

/** O que a equipe registrou pelo celular nas obras; o que falta conferir vem marcado. */
export function RecentStagesCard({ stages }: { stages: RecentStage[] | undefined }) {
  return (
    <section className={`${cardCls} p-6`}>
      <DashboardCardTitle title="Registrado nas obras" />
      {stages === undefined ? (
        <Skeleton className="mt-4 h-48" />
      ) : stages.length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-500">
          Nenhuma etapa registrada nos últimos 7 dias.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-100">
          {stages.slice(0, MAX_ROWS).map((stage) => (
            <li key={stage._id}>
              <Link
                to="/engenharia/obras/$obraSlug/servicos"
                params={{ obraSlug: stage.projectSlug }}
                className="block rounded-md py-3 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span className="flex items-baseline gap-3">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-900">
                    {stage.description}
                  </span>
                  <span className="shrink-0 text-xs text-slate-500 tabular-nums">
                    {shortDateTime(stage.createdAt)}
                  </span>
                </span>
                <span className="mt-0.5 flex items-baseline gap-3 text-xs text-slate-500">
                  <span className="min-w-0 flex-1 truncate">
                    {[stage.projectName, stage.disciplineName, stage.location]
                      .filter(Boolean)
                      .join(", ")}
                    {stage.participants.length > 0
                      ? ` · ${stage.participants.map((person) => person.name).join(", ")}`
                      : ""}
                  </span>
                  {stage.reviewedAt === null ? (
                    <span className="shrink-0 font-medium text-amber-700">Para conferir</span>
                  ) : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
