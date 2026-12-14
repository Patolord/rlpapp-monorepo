import { PositionSwatch } from "@/components/leaflet/position-swatch";
import {
  countByStatus,
  IN_SERVICE_STATUSES,
  isLocated,
  type CrewMember,
  type LocatedCrewMember,
} from "@/lib/mapa/crew";
import { describePosition } from "@/lib/rh/live-location";
import { LIVE_STATUS_COLOR, LIVE_STATUS_LABEL } from "@/lib/rh/time-clock";
import { cn } from "@/lib/utils";

import { PanelSection } from "./panel-section";

function CrewRow({ person, now }: { person: CrewMember; now: number }) {
  const position = describePosition(person, now);
  const color = LIVE_STATUS_COLOR[person.status];
  return (
    <>
      {position ? (
        // O mesmo desenho do mapa: com anel, posição em tempo real.
        <PositionSwatch
          className="mt-1"
          kind={position.source === "punch" ? "punch" : position.age === "stale" ? "stale" : "live"}
          color={color}
        />
      ) : (
        <span className="mx-0.5 mt-1.5 size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{person.name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {LIVE_STATUS_LABEL[person.status]} · {person.projectName ?? "sem obra identificada"}
        </span>
        {position === null ? (
          <span className="block text-xs text-amber-700">
            marcação sem posição: não aparece no mapa
          </span>
        ) : (
          <span
            className={cn(
              "block text-xs tabular-nums",
              position.source === "punch"
                ? "text-muted-foreground"
                : position.age === "stale"
                  ? "text-amber-700"
                  : "font-medium text-foreground"
            )}
          >
            {position.label}
            {position.source === "punch" && !person.locationExact ? (
              <span className="text-amber-700"> · fora da cerca</span>
            ) : null}
          </span>
        )}
      </span>
    </>
  );
}

/** Quem está em serviço agora, pelo status do ponto; clicar leva o mapa até a pessoa. */
export function CrewSection({
  crew,
  now,
  showsLive,
  onFocus,
}: {
  /** Em serviço agora; `undefined` enquanto carrega. */
  crew: CrewMember[] | undefined;
  now: number;
  /** Quem olha vê a localização em serviço: a legenda explica os dois tipos de posição. */
  showsLive: boolean;
  onFocus: (person: LocatedCrewMember) => void;
}) {
  const counts = countByStatus(crew ?? []);
  return (
    <PanelSection title="Equipe em serviço agora" count={crew?.length ?? 0}>
      <div className="space-y-2 px-3 pb-2">
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {IN_SERVICE_STATUSES.map((status) => (
            <span key={status} className="inline-flex items-center gap-1.5">
              <span
                className="size-2.5 rounded-full"
                style={{ backgroundColor: LIVE_STATUS_COLOR[status] }}
              />
              <span className="font-semibold tabular-nums">{crew ? counts[status] : "–"}</span>
              <span className="text-muted-foreground">{LIVE_STATUS_LABEL[status]}</span>
            </span>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          {showsLive
            ? "Com anel, a posição em tempo real de quem compartilha a localização em serviço. Sem anel, a posição da última marcação de ponto de hoje."
            : "A posição de cada pessoa é a da última marcação de ponto de hoje."}
        </p>
      </div>
      {crew === undefined ? (
        <p className="px-3 pb-3 text-sm text-muted-foreground">Carregando a equipe…</p>
      ) : crew.length === 0 ? (
        <p className="px-3 pb-3 text-sm text-muted-foreground">Ninguém em serviço agora.</p>
      ) : (
        <ul className="pb-1">
          {crew.map((person) => (
            <li key={person.userId}>
              {isLocated(person) ? (
                <button
                  type="button"
                  onClick={() => onFocus(person)}
                  className="flex w-full items-start gap-2.5 px-3 py-2 text-left transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                >
                  <CrewRow person={person} now={now} />
                </button>
              ) : (
                <div className="flex items-start gap-2.5 px-3 py-2">
                  <CrewRow person={person} now={now} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </PanelSection>
  );
}
