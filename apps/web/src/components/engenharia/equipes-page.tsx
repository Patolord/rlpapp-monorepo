import { api } from "@rlpapp/backend/convex/_generated/api";
import { PageHeader } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";

import { cardCls } from "@/components/dashboard/dashboard-card";
import { AssignTechniciansDialog } from "@/components/engenharia/assign-technicians-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCan } from "@/hooks/use-can";
import { usePackedQuery } from "@/hooks/use-packed-query";
import {
  useCrewInService,
  type CrewInService,
  type PersonInService,
} from "@/hooks/use-crew-in-service";
import { useDayNow } from "@/hooks/use-day-now";
import { useNowEvery } from "@/hooks/use-now-every";
import {
  deadlineLabel,
  obraRows,
  RECENT_STAGES_MS,
  visitsByTechnician,
  type ObraRow,
  type RecentStage,
  type TeamMember,
} from "@/lib/engenharia/engineering-home";
import { obraLinkSlug } from "@/lib/engenharia/obra-paths";
import { dayRange } from "@/lib/mapa/visits";
import { initials, todayDateKey } from "@/lib/rh/time-clock";
import { cn } from "@/lib/utils";

/** O que se sabe da pessoa hoje: se está em serviço (para quem vê isso) e as visitas de manutenção. */
function memberDetail(
  member: TeamMember,
  obraId: string | null,
  crew: CrewInService,
  visitCount: number
): { text: string; working: boolean } {
  const punch = crew?.get(member._id);
  const parts: string[] = [];
  if (punch) {
    if (punch.projectId === null) parts.push("Em serviço");
    else if (punch.projectId === obraId) parts.push("Em serviço nesta obra");
    else parts.push(`Em serviço em ${punch.projectName ?? "outra obra"}`);
  } else if (crew) parts.push("Fora de serviço agora");
  if (visitCount > 0) parts.push(`${visitCount} ${visitCount === 1 ? "visita" : "visitas"} hoje`);
  return {
    text: parts.join(" · "),
    // Verde só para quem está nesta obra; sem obra designada, para quem está em serviço.
    working: punch !== undefined && (obraId === null || punch.projectId === obraId),
  };
}

function Members({
  members,
  obraId,
  crew,
  visitCounts,
  className = "space-y-2.5",
}: {
  members: readonly TeamMember[];
  obraId: string | null;
  crew: CrewInService;
  visitCounts: ReadonlyMap<string, number>;
  className?: string;
}) {
  return (
    <ul className={className}>
      {members.map((member) => {
        const detail = memberDetail(member, obraId, crew, visitCounts.get(member._id) ?? 0);
        return (
          <li key={member._id} className="flex items-center gap-3">
            <span
              aria-hidden
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
                detail.working
                  ? "bg-emerald-100 text-emerald-800 ring-2 ring-emerald-500"
                  : "bg-slate-100 text-slate-600"
              )}
            >
              {initials(member.name)}
            </span>
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-sm font-medium text-slate-900">
                {member.name}
              </span>
              {detail.text ? (
                <span className="block text-xs text-slate-500">{detail.text}</span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Quem está em serviço na obra sem ter sido designado para ela. */
function undesignatedInService(row: ObraRow, crew: CrewInService): PersonInService[] {
  const designated = new Set<string>(row.team.map((member) => member._id));
  return [...(crew?.values() ?? [])].filter(
    (person) => person.projectId === row.obra._id && !designated.has(person.userId)
  );
}

function ObraTeamCard({
  row,
  crew,
  visitCounts,
  lastStage,
  canManage,
}: {
  row: ObraRow;
  crew: CrewInService;
  visitCounts: ReadonlyMap<string, number>;
  lastStage: RecentStage | undefined;
  canManage: boolean;
}) {
  const visitors = undesignatedInService(row, crew);
  return (
    <li className={`${cardCls} flex flex-col gap-4 p-5`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            to="/engenharia/obras/$obraSlug"
            params={{ obraSlug: obraLinkSlug(row.obra) }}
            className="block truncate font-semibold text-slate-900 hover:underline"
          >
            {row.obra.name}
          </Link>
          <p className={cn("text-xs whitespace-nowrap", row.late ? "font-medium text-red-600" : "text-slate-500")}>
            {deadlineLabel(row)}
            {row.percent === null ? "" : `, ${row.percent}%`}
          </p>
        </div>
        {canManage ? (
          <AssignTechniciansDialog
            projectId={row.obra._id}
            trigger={
              <Button variant="outline" size="sm">
                {row.team.length === 0 ? "Montar equipe" : "Mudar equipe"}
              </Button>
            }
          />
        ) : null}
      </div>
      {row.team.length === 0 ? (
        <p className="text-sm text-amber-700">Ninguém designado para esta obra.</p>
      ) : (
        <Members members={row.team} obraId={row.obra._id} crew={crew} visitCounts={visitCounts} />
      )}
      {visitors.length > 0 ? (
        <p className="text-xs text-slate-500">
          Também em serviço aqui:{" "}
          <span className="text-slate-700">{visitors.map((person) => person.name).join(", ")}</span>
        </p>
      ) : null}
      {lastStage ? (
        <p className="mt-auto border-t border-slate-100 pt-3 text-xs text-slate-500">
          Último registro: <span className="text-slate-700">{lastStage.description}</span>
        </p>
      ) : null}
    </li>
  );
}

/** Quem está em cada obra, quem está sem obra e, para quem pode ver, quem está em serviço. */
export function EquipesPage() {
  const now = useNowEvery(60_000);
  const today = todayDateKey(new Date(now));
  const dayNow = useDayNow(today);
  const canManage = useCan("obras.gestao");
  const canSeeOrders = useCan("ordens.read");
  const canSeeStages = useCan("servicos.read");

  const obras = usePackedQuery(api.projects.list, {});
  const teams = usePackedQuery(api.projects.listTeams, {});
  const visits = usePackedQuery(api.serviceOrders.list, canSeeOrders ? dayRange(today) : "skip");
  const recent = usePackedQuery(
    api.fieldServices.listRecentStages,
    canSeeStages ? { since: dayNow - RECENT_STAGES_MS } : "skip"
  );
  const crew = useCrewInService(today);

  const rows = useMemo(
    () => (obras && teams ? obraRows(obras, teams, today) : undefined),
    [obras, teams, today]
  );
  const visitCounts = useMemo(
    () =>
      new Map(
        visitsByTechnician(visits?.orders ?? []).flatMap((technician) =>
          technician.technicianId ? [[technician.technicianId, technician.visits.length]] : []
        )
      ),
    [visits]
  );

  return (
    <div className="mx-auto max-w-[1400px] space-y-6 p-2">
      <PageHeader title="Equipes" description="Quem está em cada obra em andamento." />
      {!rows || !teams ? (
        <div className="grid gap-4 md:grid-cols-2 min-[88rem]:grid-cols-3">
          <Skeleton className="h-56 rounded-xl" />
          <Skeleton className="h-56 rounded-xl" />
          <Skeleton className="h-56 rounded-xl" />
        </div>
      ) : (
        <>
          {teams.unassigned.length > 0 ? (
            <section className={`${cardCls} space-y-4 p-5`}>
              <h2 className="font-semibold text-slate-900">
                Sem obra <span className="text-slate-500">{teams.unassigned.length}</span>
              </h2>
              <Members
                members={teams.unassigned}
                obraId={null}
                crew={crew}
                visitCounts={visitCounts}
                className="grid gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-4"
              />
            </section>
          ) : null}
          {rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">Nenhuma obra em andamento.</p>
          ) : (
            <ul className="grid gap-4 md:grid-cols-2 min-[88rem]:grid-cols-3">
              {rows.map((row) => (
                <ObraTeamCard
                  key={row.obra._id}
                  row={row}
                  crew={crew}
                  visitCounts={visitCounts}
                  lastStage={recent?.stages.find((stage) => stage.projectId === row.obra._id)}
                  canManage={canManage}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
