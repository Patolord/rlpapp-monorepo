import { ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";

import { PositionSwatch } from "@/components/leaflet/position-swatch";
import { IN_SERVICE_STATUSES } from "@/lib/mapa/crew";
import { OBRA_STATUS_COLOR, type ObraStatus } from "@/lib/mapa/obra-pins";
import { VISIT_COLOR } from "@/lib/mapa/visits";
import { LIVE_STATUS_COLOR, LIVE_STATUS_LABEL } from "@/lib/rh/time-clock";

import { LIVE_LOCATION_STALE_MS } from "@rlpapp/shared/rh/liveLocation";

import { obraStatusLabel } from "./obra-status";

const STALE_MINUTES = LIVE_LOCATION_STALE_MS / 60_000;

const GROUP_LABEL = "w-11 shrink-0 font-medium text-muted-foreground";

/**
 * Legenda do que está desenhado no mapa: a cor de cada status de obra, a de
 * cada status da equipe e de onde vem a posição de cada pessoa. Recolhe para
 * um botão; começa recolhida onde o mapa é estreito.
 */
export function MapLegend({
  statuses,
  showsCrew,
  showsVisits,
  showsLive,
  startsOpen,
}: {
  /** Status das obras desenhadas. */
  statuses: Array<ObraStatus | "none">;
  /** Há pessoas desenhadas. */
  showsCrew: boolean;
  /** Há check-ins de OS desenhados. */
  showsVisits: boolean;
  /** Quem olha vê a localização em serviço: a legenda explica os tipos de posição. */
  showsLive: boolean;
  startsOpen: boolean;
}) {
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? startsOpen;

  if (statuses.length === 0 && !showsCrew) return null;

  if (!open) {
    return (
      <button
        type="button"
        aria-expanded={false}
        onClick={() => setChoice(true)}
        className="pointer-events-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium shadow-md outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring/45"
      >
        Legenda
        <ChevronUp className="size-3.5 text-muted-foreground" />
      </button>
    );
  }

  return (
    <div className="pointer-events-auto flex min-w-0 items-start gap-1 rounded-lg border border-border bg-card py-1.5 pr-1 pl-2.5 text-xs shadow-md">
      <dl className="min-w-0 flex-1 space-y-1 py-0.5">
        {statuses.length > 0 ? (
          <div className="flex gap-2">
            <dt className={GROUP_LABEL}>Obras</dt>
            <dd className="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
              {statuses.map((status) => (
                <span key={status} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span
                    className="size-2.5 rounded-[3px]"
                    style={{ backgroundColor: OBRA_STATUS_COLOR[status] }}
                  />
                  {obraStatusLabel(status)}
                </span>
              ))}
            </dd>
          </div>
        ) : null}
        {showsCrew ? (
          <div className="flex gap-2">
            <dt className={GROUP_LABEL}>Equipe</dt>
            <dd className="min-w-0 space-y-1">
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {IN_SERVICE_STATUSES.map((status) => (
                  <span key={status} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span
                      className="size-2.5 rounded-full"
                      style={{ backgroundColor: LIVE_STATUS_COLOR[status] }}
                    />
                    {LIVE_STATUS_LABEL[status]}
                  </span>
                ))}
              </div>
              {showsLive ? (
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <PositionSwatch kind="live" color={LIVE_STATUS_COLOR.on_site} />
                    Posição em tempo real
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <PositionSwatch kind="stale" color={LIVE_STATUS_COLOR.on_site} />
                    Sem atualizar há mais de {STALE_MINUTES} min
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <PositionSwatch kind="punch" color={LIVE_STATUS_COLOR.on_site} />
                    Última marcação de ponto
                  </span>
                </div>
              ) : (
                <div className="text-muted-foreground">
                  Posição da última marcação de ponto de hoje.
                </div>
              )}
            </dd>
          </div>
        ) : null}
        {showsVisits ? (
          <div className="flex gap-2">
            <dt className={GROUP_LABEL}>OS</dt>
            <dd className="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-full" style={{ backgroundColor: VISIT_COLOR }} />
                Técnico no cliente
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="size-2 rounded-full opacity-50"
                  style={{ backgroundColor: VISIT_COLOR }}
                />
                Visita de hoje já concluída
              </span>
            </dd>
          </div>
        ) : null}
      </dl>
      <button
        type="button"
        aria-expanded
        aria-label="Recolher a legenda"
        title="Recolher a legenda"
        onClick={() => setChoice(false)}
        className="flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring/45"
      >
        <ChevronDown className="size-3.5" />
      </button>
    </div>
  );
}
