import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { DashboardCardTitle, cardCls } from "@/components/dashboard/dashboard-card";
import { LiveMap } from "@/components/rh/time-clock/live-map";
import type { LiveData } from "@/components/rh/time-clock/live-person";
import { Skeleton } from "@/components/ui/skeleton";
import { groupTeam, TEAM_STATUS_ORDER, type TeamGroup, type TeamPerson } from "@/lib/diretoria/team-now";
import type { LiveLocationRow } from "@/lib/rh/live-location";
import {
  formatTime,
  LIVE_STATUS_COLOR,
  LIVE_STATUS_LABEL,
  type LiveStatus,
} from "@/lib/rh/time-clock";
import { cn } from "@/lib/utils";

/** Uma barra com todo mundo do ponto, repartida pela situação de agora. */
function PresenceBar({ people }: { people: readonly TeamPerson[] }) {
  const counts = new Map<LiveStatus, number>();
  for (const person of people) counts.set(person.status, (counts.get(person.status) ?? 0) + 1);
  const shown = TEAM_STATUS_ORDER.filter((status) => counts.has(status));
  return (
    <div className="space-y-3">
      <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden>
        {shown.map((status) => (
          <span
            key={status}
            style={{ flexGrow: counts.get(status), backgroundColor: LIVE_STATUS_COLOR[status] }}
          />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {shown.map((status) => (
          <li key={status} className="inline-flex items-center gap-2">
            <span
              className="size-2.5 rounded-full"
              style={{ backgroundColor: LIVE_STATUS_COLOR[status] }}
            />
            <span className="font-semibold text-slate-900 tabular-nums">{counts.get(status)}</span>
            <span className="text-slate-600">{LIVE_STATUS_LABEL[status]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function personDetail(person: TeamPerson): string {
  switch (person.status) {
    case "on_site":
      return `desde ${formatTime(person.since)}`;
    case "lunch":
      return `almoço desde ${formatTime(person.since)}`;
    case "away":
      return `saiu às ${formatTime(person.since)}, volta`;
    case "left":
      return `saiu às ${formatTime(person.since)}`;
    default:
      return "";
  }
}

function GroupList({
  group,
  selectedPerson,
  selectedObra,
  onSelectPerson,
  onSelectObra,
}: {
  group: TeamGroup;
  selectedPerson: string | null;
  selectedObra: string | null;
  onSelectPerson: (person: TeamPerson) => void;
  onSelectObra: (projectId: string) => void;
}) {
  const { projectId } = group;
  const title = (
    <>
      <span className="min-w-0 flex-1 truncate text-left">{group.title}</span>
      <span className="text-slate-500 tabular-nums">{group.people.length}</span>
    </>
  );
  const titleCls = "flex w-full items-center gap-2 px-2 py-1.5 text-sm font-semibold text-slate-900";
  return (
    <li>
      {projectId ? (
        <button
          type="button"
          aria-pressed={selectedObra === projectId}
          onClick={() => onSelectObra(projectId)}
          className={cn(
            titleCls,
            "rounded-md hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            selectedObra === projectId && "bg-slate-100"
          )}
        >
          {title}
        </button>
      ) : (
        <p className={titleCls}>{title}</p>
      )}
      <ul>
        {group.people.map((person) => {
          const row = (
            <>
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: LIVE_STATUS_COLOR[person.status] }}
              />
              <span className="min-w-0 flex-1 truncate text-left text-slate-700">{person.name}</span>
              <span className="shrink-0 text-xs text-slate-500 tabular-nums">
                {personDetail(person)}
              </span>
            </>
          );
          const rowCls = "flex w-full items-center gap-2.5 px-2 py-1 text-sm";
          // Sem posição não há o que mostrar no mapa.
          return (
            <li key={person.userId}>
              {person.latitude === null || person.status === "absent" ? (
                <div className={rowCls}>{row}</div>
              ) : (
                <button
                  type="button"
                  aria-pressed={selectedPerson === person.userId}
                  onClick={() => onSelectPerson(person)}
                  className={cn(
                    rowCls,
                    "rounded-md hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    selectedPerson === person.userId && "bg-slate-100"
                  )}
                >
                  {row}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </li>
  );
}

/** Quem está onde agora: a lista por obra e o mapa lado a lado. */
export function TeamNowCard({
  live,
  liveLocations,
  now,
}: {
  live: LiveData | undefined;
  /** `null` para quem não vê a localização em serviço. */
  liveLocations: LiveLocationRow[] | null | undefined;
  now: number;
}) {
  const [selectedPerson, setSelectedPerson] = useState<string | null>(null);
  const [selectedObra, setSelectedObra] = useState<string | null>(null);
  const groups = useMemo(() => groupTeam(live?.people ?? []), [live]);

  function selectPerson(person: TeamPerson) {
    const next = selectedPerson === person.userId ? null : person.userId;
    setSelectedPerson(next);
    setSelectedObra(next ? person.projectId : null);
  }
  function selectObra(projectId: string) {
    setSelectedPerson(null);
    setSelectedObra((current) => (current === projectId ? null : projectId));
  }

  return (
    <section className={`${cardCls} space-y-5 p-6`}>
      <DashboardCardTitle
        title="Onde está a equipe"
        action={
          <Link to="/rh/ponto" className="text-sm font-medium text-primary hover:underline">
            Abrir o ponto
          </Link>
        }
      />
      {live === undefined ? (
        <Skeleton className="h-[420px]" />
      ) : live.people.length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-500">
          Ninguém bate ponto pelo app ainda. Quem recebe a permissão de registrar ponto aparece
          aqui.
        </p>
      ) : (
        <>
          <PresenceBar people={live.people} />
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
            <ul className="-mx-2 max-h-[460px] lg:max-h-[760px] space-y-3 overflow-y-auto">
              {groups.map((group) => (
                <GroupList
                  key={group.key}
                  group={group}
                  selectedPerson={selectedPerson}
                  selectedObra={selectedObra}
                  onSelectPerson={selectPerson}
                  onSelectObra={selectObra}
                />
              ))}
            </ul>
            <LiveMap
              live={live}
              liveLocations={liveLocations}
              now={now}
              selectedPerson={selectedPerson}
              selectedWorksite={selectedObra}
              className="h-[380px] lg:h-[510px]"
            />
          </div>
        </>
      )}
    </section>
  );
}
