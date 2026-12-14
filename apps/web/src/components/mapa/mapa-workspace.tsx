import { MapPinPlus, PanelLeftClose, PanelLeftOpen, Scan, X } from "lucide-react";
import { lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { LazyMapFrame } from "@/components/leaflet/lazy-map-frame";
import type { MapPosition } from "@/components/leaflet/osm-map";
import { PositionSwatch } from "@/components/leaflet/position-swatch";
import { Button } from "@/components/ui/button";
import {
  crewByObra,
  crewInService,
  IN_SERVICE_STATUSES,
  isLocated,
  type CrewMember,
  type LocatedCrewMember,
} from "@/lib/mapa/crew";
import {
  filterObras,
  OBRA_STATUS_COLOR,
  splitByPosition,
  statusesInUse,
  type ObraPin,
  type ObraStatusFilter,
  type PlacedObra,
} from "@/lib/mapa/obra-pins";
import { LIVE_STATUS_COLOR, LIVE_STATUS_LABEL } from "@/lib/rh/time-clock";
import { cn } from "@/lib/utils";

import { LIVE_LOCATION_STALE_MS } from "@rlpapp/shared/rh/liveLocation";

import type { MapFocus } from "./mapa-map";
import { MapaPanel, type MapLayers } from "./mapa-panel";
import { obraStatusLabel } from "./obra-status";

const MapaMap = lazy(() => import("./mapa-map"));

/** Largura (px) a partir da qual o painel fica ao lado do mapa, e não por cima. */
const SIDE_BY_SIDE_MIN_WIDTH = 760;

const STALE_MINUTES = LIVE_LOCATION_STALE_MS / 60_000;

const NO_CREW: LocatedCrewMember[] = [];
const NO_OBRAS: PlacedObra[] = [];

/**
 * Tela do mapa já com os dados: o mapa, o painel ao lado e o modo de marcar a
 * posição de uma obra. Não busca nada; quem busca é `MapaPage`.
 */
export function MapaWorkspace({
  pins,
  people,
  now,
  showsLive,
  canEdit,
  onSetLocation,
  onLocateByAddress,
}: {
  /** Obras ativas; `undefined` enquanto carrega. */
  pins: ObraPin[] | undefined;
  /** Pessoas do ponto de hoje; `null` para quem não vê o ponto, `undefined` carregando. */
  people: CrewMember[] | null | undefined;
  /** O "agora" da tela: envelhece o "há 3 min" das posições em tempo real. */
  now: number;
  /** Quem olha vê a localização em serviço (as posições em tempo real já vêm em `people`). */
  showsLive: boolean;
  canEdit: boolean;
  /** Grava a posição marcada à mão; `null` volta à posição do endereço. */
  onSetLocation: (obra: ObraPin, position: MapPosition | null) => Promise<void>;
  onLocateByAddress: () => Promise<void>;
}) {
  const [layers, setLayers] = useState<MapLayers>({ obras: true, crew: true });
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<ObraStatusFilter>("all");
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [fitKey, setFitKey] = useState(0);
  const [placing, setPlacing] = useState<ObraPin | null>(null);
  const [locating, setLocating] = useState(false);

  // O painel fica ao lado do mapa quando cabe; senão abre por cima dele. Até
  // o usuário escolher, ele começa aberto só onde cabe ao lado.
  const containerRef = useRef<HTMLDivElement>(null);
  const [sideBySide, setSideBySide] = useState(true);
  const [panelChoice, setPanelChoice] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const measure = () => setSideBySide(container.clientWidth >= SIDE_BY_SIDE_MIN_WIDTH);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);
  const panelOpen = panelChoice ?? sideBySide;
  const closeOverlayPanel = () => {
    if (!sideBySide) setPanelChoice(false);
  };

  const split = useMemo(() => splitByPosition(pins ?? []), [pins]);
  const filtered = useMemo(
    () => splitByPosition(filterObras(pins ?? [], { search, status })),
    [pins, search, status]
  );
  const statusOptions = useMemo(() => statusesInUse(pins ?? []), [pins]);
  // "Localizar pelo endereço" busca todas as obras sem posição que têm endereço,
  // qualquer que seja o filtro da lista.
  const locatableCount = useMemo(
    () => split.unplaced.filter((obra) => obra.address !== null).length,
    [split]
  );

  const crew = useMemo(() => (people ? crewInService(people) : people), [people]);
  const locatedCrew = useMemo(() => (crew ?? []).filter(isLocated), [crew]);
  const crewAtObra = useMemo(() => (crew ? crewByObra(crew) : null), [crew]);
  const crewCountByObra = useMemo(
    () =>
      crewAtObra
        ? new Map(Array.from(crewAtObra, ([projectId, list]) => [projectId, list.length]))
        : null,
    [crewAtObra]
  );

  const placingId = placing?.projectId ?? null;
  useEffect(() => {
    if (placingId === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPlacing(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [placingId]);

  function focusOn(kind: MapFocus["kind"], id: string) {
    setLayers((current) => ({ ...current, [kind === "obra" ? "obras" : "crew"]: true }));
    setFocus((current) => ({ kind, id, nonce: (current?.nonce ?? 0) + 1 }));
    closeOverlayPanel();
  }

  function startPlacing(obra: ObraPin) {
    setPlacing(obra);
    closeOverlayPanel();
  }

  function place(position: MapPosition) {
    if (!placing) return;
    const obra = placing;
    setPlacing(null);
    void onSetLocation(obra, position);
  }

  async function locateByAddress() {
    setLocating(true);
    try {
      await onLocateByAddress();
    } finally {
      setLocating(false);
    }
  }

  const loading = pins === undefined;
  const nothingPlaced = !loading && split.placed.length === 0;
  const drawnObras = layers.obras ? filtered.placed : NO_OBRAS;
  const drawnCrew = layers.crew ? locatedCrew : NO_CREW;
  const legendStatuses = statusesInUse(drawnObras);

  return (
    <div className="flex h-[calc(100svh-6rem)] min-h-[30rem] flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div>
          <h1 className="text-2xl font-bold">Mapa</h1>
          <p className="text-sm text-muted-foreground">
            {people === null
              ? "Onde fica cada obra ativa."
              : showsLive
                ? "Onde fica cada obra ativa e quem está em serviço agora: em tempo real para quem compartilha a localização em serviço, pela última marcação de ponto para os demais."
                : "Onde fica cada obra ativa e quem está em serviço agora, pela última marcação de ponto."}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          aria-expanded={panelOpen}
          aria-controls="mapa-painel"
          onClick={() => setPanelChoice(!panelOpen)}
        >
          {panelOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
          {panelOpen ? "Ocultar lista" : "Mostrar lista"}
        </Button>
      </div>

      <div ref={containerRef} className="relative flex min-h-0 flex-1 gap-3">
        <aside
          id="mapa-painel"
          aria-label="Painel do mapa"
          hidden={!panelOpen}
          className={cn(
            "h-full w-[22rem] shrink-0",
            !sideBySide &&
              "absolute inset-y-0 left-0 z-10 w-[min(22rem,calc(100%-2.75rem))] rounded-xl shadow-xl"
          )}
        >
          <MapaPanel
            loading={loading}
            layers={layers}
            onToggleLayer={(layer) =>
              setLayers((current) => ({ ...current, [layer]: !current[layer] }))
            }
            search={search}
            onSearchChange={setSearch}
            status={status}
            statusOptions={statusOptions}
            onStatusChange={setStatus}
            placed={filtered.placed}
            unplaced={filtered.unplaced}
            totalPlaced={split.placed.length}
            locatableCount={locatableCount}
            crew={crew}
            now={now}
            showsLive={showsLive}
            crewCountByObra={crewCountByObra}
            canEdit={canEdit}
            placingId={placingId}
            locating={locating}
            onFocusObra={(obra) => focusOn("obra", obra.projectId)}
            onFocusPerson={(person) => focusOn("person", person.userId)}
            onStartPlacing={startPlacing}
            onLocateByAddress={() => void locateByAddress()}
          />
        </aside>

        {/* `isolate`: os z-index do Leaflet (até 1000) ficam presos aqui dentro. */}
        <div className="relative isolate min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-muted">
          <LazyMapFrame className="size-full">
            <MapaMap
              obras={drawnObras}
              crew={drawnCrew}
              now={now}
              crewByObra={crewAtObra}
              ready={!loading && people !== undefined}
              fitKey={fitKey}
              focus={focus}
              placing={placing !== null}
              onPlace={place}
              canEdit={canEdit}
              onAdjust={startPlacing}
              onResetToAddress={(obra) => void onSetLocation(obra, null)}
            />
          </LazyMapFrame>

          <div className="pointer-events-none absolute inset-x-0 top-3 z-[1001] flex justify-center pr-3 pl-14">
            {placing ? (
              <div
                role="status"
                className="pointer-events-auto flex max-w-full items-center gap-3 rounded-lg bg-primary py-2 pr-2 pl-3 text-primary-foreground shadow-lg"
              >
                <MapPinPlus className="size-4 shrink-0" />
                <span className="min-w-0 text-sm">
                  Clique no mapa onde fica <strong className="font-semibold">{placing.name}</strong>
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  className="shrink-0"
                  onClick={() => setPlacing(null)}
                >
                  <X />
                  Cancelar
                </Button>
              </div>
            ) : nothingPlaced && !panelOpen ? (
              <div className="pointer-events-auto flex max-w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card px-3 py-2 shadow-lg">
                <span className="text-sm">Nenhuma obra tem posição no mapa ainda.</span>
                <Button size="xs" className="shrink-0" onClick={() => setPanelChoice(true)}>
                  Ver obras sem posição
                </Button>
              </div>
            ) : null}
          </div>

          {/* Logo abaixo do zoom do Leaflet, para os popups terem o topo livre. */}
          {drawnObras.length + drawnCrew.length > 0 ? (
            <Button
              variant="outline"
              size="icon-sm"
              className="absolute top-[84px] left-[11px] z-[1000]"
              aria-label="Ver tudo no mapa"
              title="Ver tudo no mapa"
              onClick={() => setFitKey((key) => key + 1)}
            >
              <Scan />
            </Button>
          ) : null}

          {legendStatuses.length > 0 || drawnCrew.length > 0 ? (
            <div
              className={cn(
                "absolute left-3 z-[1000] space-y-1 rounded-lg border border-border bg-card/95 px-2.5 py-1.5 text-xs shadow-sm",
                // Ao lado da atribuição do mapa quando cabe; senão, acima dela.
                sideBySide ? "bottom-3 max-w-[calc(100%-11rem)]" : "bottom-7 max-w-[calc(100%-1.5rem)]"
              )}
            >
              <div className="flex flex-wrap gap-x-3 gap-y-1">
              {legendStatuses.map((option) => (
                <span key={option} className="inline-flex items-center gap-1.5">
                  <span
                    className="size-2.5 rounded-[3px]"
                    style={{ backgroundColor: OBRA_STATUS_COLOR[option] }}
                  />
                  {obraStatusLabel(option)}
                </span>
              ))}
              {drawnCrew.length > 0
                ? IN_SERVICE_STATUSES.map((option) => (
                    <span key={option} className="inline-flex items-center gap-1.5">
                      <span
                        className="size-2.5 rounded-full"
                        style={{ backgroundColor: LIVE_STATUS_COLOR[option] }}
                      />
                      {LIVE_STATUS_LABEL[option]}
                    </span>
                  ))
                : null}
              </div>
              {showsLive && drawnCrew.length > 0 ? (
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
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
