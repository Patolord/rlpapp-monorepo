import {
  countByStatus,
  IN_SERVICE_STATUSES,
  isLocated,
  type CrewMember,
  type LocatedCrewMember,
} from "@/lib/mapa/crew";
import { formatTime, LIVE_STATUS_COLOR, LIVE_STATUS_LABEL } from "@/lib/rh/time-clock";

import { PanelSection } from "./panel-section";

function CrewRow({ person }: { person: CrewMember }) {
  return (
    <>
      <span
        className="mt-1.5 size-2.5 shrink-0 rounded-full"
        style={{ backgroundColor: LIVE_STATUS_COLOR[person.status] }}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{person.name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {LIVE_STATUS_LABEL[person.status]} · {person.projectName ?? "sem obra identificada"}
        </span>
        {!person.locationExact || !isLocated(person) ? (
          <span className="block text-xs text-amber-700">
            {isLocated(person) ? "fora da cerca" : "marcação sem posição: não aparece no mapa"}
          </span>
        ) : null}
      </span>
      <span
        className="mt-0.5 shrink-0 text-xs tabular-nums text-muted-foreground"
        title="Horário da última marcação"
      >
        desde {formatTime(person.since)}
      </span>
    </>
  );
}

/** Quem está em serviço agora, pelo status do ponto; clicar leva o mapa até a pessoa. */
export function CrewSection({
  crew,
  onFocus,
}: {
  /** Em serviço agora; `undefined` enquanto carrega. */
  crew: CrewMember[] | undefined;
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
          A posição de cada pessoa é a da última marcação de ponto de hoje.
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
                  <CrewRow person={person} />
                </button>
              ) : (
                <div className="flex items-start gap-2.5 px-3 py-2">
                  <CrewRow person={person} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </PanelSection>
  );
}
