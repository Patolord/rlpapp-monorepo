import { Loader2, MapPinPlus, X } from "lucide-react";
import {
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { LazyMapFrame } from "@/components/leaflet/lazy-map-frame";
import type { MapInset, MapPosition } from "@/components/leaflet/osm-map";
import { Button } from "@/components/ui/button";
import {
  crewByObra,
  crewInService,
  isLocated,
  type CrewMember,
  type LocatedCrewMember,
} from "@/lib/mapa/crew";
import {
  filterObras,
  isLookingUp,
  splitByPosition,
  statusesInUse,
  type ObraPin,
  type ObraStatusFilter,
  type PlacedObra,
} from "@/lib/mapa/obra-pins";
import type { VisitPin } from "@/lib/mapa/visits";
import { cn } from "@/lib/utils";

import { MapLegend } from "./map-legend";
import { MapZoomControls } from "./map-zoom-controls";
import type { MapaMapControls, MapFocus } from "./mapa-map";
import { MapaPanel, type MapLayers } from "./mapa-panel";
import { ObraAddressDialog } from "./obra-address-dialog";
import { QuietAction } from "./quiet-action";

const MapaMap = lazy(() => import("./mapa-map"));

/** Largura (px) do mapa a partir da qual a lista cabe ao lado do resto, e não por cima. */
const WIDE_MIN_WIDTH = 900;
/** Largura (px) do mapa a partir da qual a legenda já começa aberta. */
const OPEN_LEGEND_MIN_WIDTH = 1100;

// Medidas aproximadas (px) do que flutua sobre o mapa, para o enquadramento
// e os popups ficarem na parte livre: a margem em volta, a coluna do zoom, a
// faixa de baixo (atribuição do mapa) e, no mapa estreito, a fileira da
// legenda recolhida. O cartão da busca é medido (`toolbarSize`).
const EDGE = 14;
const ZOOM_WIDTH = 32;
const BOTTOM_STRIP = 32;
const NARROW_BOTTOM_ROW = 44;

const NO_CREW: LocatedCrewMember[] = [];
const NO_OBRAS: PlacedObra[] = [];
const NO_VISITS: VisitPin[] = [];

function obrasCount(count: number): string {
  return count === 1 ? "1 obra" : `${count} obras`;
}

/**
 * Tela do mapa já com os dados: o mapa ocupa tudo e o resto flutua sobre ele
 * (busca, filtro, camadas e lista num cartão; legenda, zoom e avisos). Não
 * busca nada; quem busca é `MapaPage`.
 */
export function MapaWorkspace({
  pins,
  people,
  visits,
  now,
  showsLive,
  canEdit,
  onSetLocation,
  onSaveAddress,
}: {
  /** Obras ativas; `undefined` enquanto carrega. */
  pins: ObraPin[] | undefined;
  /** Pessoas do ponto de hoje; `null` para quem não vê o ponto, `undefined` carregando. */
  people: CrewMember[] | null | undefined;
  /** Check-ins de OS de hoje; `null` para quem não vê ordens de serviço, `undefined` carregando. */
  visits: VisitPin[] | null | undefined;
  /** O "agora" da tela: envelhece o "há 3 min" das posições em tempo real. */
  now: number;
  /** Quem olha vê a localização em serviço (as posições em tempo real já vêm em `people`). */
  showsLive: boolean;
  canEdit: boolean;
  /** Grava a posição marcada à mão; `null` volta à posição do endereço. */
  onSetLocation: (obra: ObraPin, position: MapPosition | null) => Promise<void>;
  /** Grava o endereço digitado (`null`: sem endereço); a posição vem sozinha depois. */
  onSaveAddress: (obra: ObraPin, address: string | null) => Promise<unknown>;
}) {
  const [layers, setLayers] = useState<MapLayers>({
    obras: true,
    crew: true,
    visits: true,
  });
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<ObraStatusFilter>("all");
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [fitKey, setFitKey] = useState(0);
  const [placing, setPlacing] = useState<ObraPin | null>(null);
  const [editingAddress, setEditingAddress] = useState<ObraPin | null>(null);
  const [unplacedOpen, setUnplacedOpen] = useState(false);
  const [revealUnplaced, setRevealUnplaced] = useState(0);
  const mapControls = useRef<MapaMapControls>(null);

  // No mapa largo a lista fica num cartão à esquerda e começa aberta; no
  // estreito ela abre por cima do mapa e começa fechada.
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(OPEN_LEGEND_MIN_WIDTH);
  const wide = width >= WIDE_MIN_WIDTH;
  const [panelChoice, setPanelChoice] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const measure = () => setWidth(container.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);
  const panelOpen = panelChoice ?? wide;
  const closeOverlayPanel = () => {
    if (!wide) setPanelChoice(false);
  };

  // O tamanho da barra de busca e camadas (a parte do cartão que fica sempre à
  // mostra) diz quanto do mapa o cartão cobre: a largura com a lista aberta ao
  // lado, a altura com ela fechada.
  const [toolbarSize, setToolbarSize] = useState({ width: 0, height: 0 });
  const measureToolbar = useCallback((toolbar: HTMLDivElement | null) => {
    if (!toolbar) return;
    const measure = () =>
      setToolbarSize((current) =>
        current.width === toolbar.offsetWidth && current.height === toolbar.offsetHeight
          ? current
          : { width: toolbar.offsetWidth, height: toolbar.offsetHeight }
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, []);

  const split = useMemo(() => splitByPosition(pins ?? []), [pins]);
  const filtered = useMemo(
    () => splitByPosition(filterObras(pins ?? [], { search, status })),
    [pins, search, status]
  );
  // A busca que só acha obra sem posição abre a seção delas, uma vez por
  // filtro: depois vale o que a pessoa escolher (abrir ou recolher).
  const filterKey = `${status}|${search.trim()}`;
  const [openedForFilter, setOpenedForFilter] = useState<string | null>(null);
  const onlyUnplacedMatch =
    filterKey !== "all|" && filtered.placed.length === 0 && filtered.unplaced.length > 0;
  if (onlyUnplacedMatch && openedForFilter !== filterKey) {
    setOpenedForFilter(filterKey);
    setUnplacedOpen(true);
  } else if (!onlyUnplacedMatch && openedForFilter !== null && openedForFilter !== filterKey) {
    // O filtro mudou: se o mesmo voltar depois, a seção abre de novo.
    setOpenedForFilter(null);
  }
  const statusOptions = useMemo(() => statusesInUse(pins ?? []), [pins]);
  const lookingUpCount = useMemo(
    () => split.unplaced.filter((obra) => isLookingUp(obra.lookupStatus)).length,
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

  const inset = useMemo<MapInset>(() => {
    const right = EDGE + ZOOM_WIDTH;
    if (wide && panelOpen) {
      return { top: 0, right, bottom: BOTTOM_STRIP, left: EDGE + toolbarSize.width };
    }
    return {
      top: EDGE + toolbarSize.height,
      right,
      bottom: BOTTOM_STRIP + (wide ? 0 : NARROW_BOTTOM_ROW),
      left: 0,
    };
  }, [wide, panelOpen, toolbarSize]);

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
    const layer = { obra: "obras", person: "crew", visit: "visits" } as const;
    setLayers((current) => ({ ...current, [layer[kind]]: true }));
    setFocus((current) => ({ kind, id, nonce: (current?.nonce ?? 0) + 1 }));
    closeOverlayPanel();
  }

  function changeSearch(next: string) {
    setSearch(next);
    // Quem digita quer ver o resultado: a lista abre.
    if (next.trim() !== "") setPanelChoice(true);
  }

  function showUnplaced() {
    // O número do aviso conta todas as obras sem posição: a lista mostra todas.
    setSearch("");
    setStatus("all");
    setPanelChoice(true);
    setUnplacedOpen(true);
    setRevealUnplaced((nonce) => nonce + 1);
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

  const loading = pins === undefined;
  const nothingPlaced = !loading && split.placed.length === 0;
  const drawnObras = layers.obras ? filtered.placed : NO_OBRAS;
  const drawnCrew = layers.crew ? locatedCrew : NO_CREW;
  const drawnVisits = layers.visits ? (visits ?? NO_VISITS) : NO_VISITS;

  // No mapa estreito, marcar a posição esconde a busca: o aviso ocupa o topo.
  const showsPanel = wide || !placing;
  // A lista aberta no mapa estreito cobre o resto (legenda, zoom, avisos).
  const showsRest = wide || !panelOpen || placing !== null;

  return (
    // `isolate`: os z-index do Leaflet (até 1000) ficam presos aqui dentro.
    <div ref={containerRef} className="relative isolate size-full min-h-80 overflow-hidden bg-muted">
      <LazyMapFrame className="size-full rounded-none!">
        <MapaMap
          obras={drawnObras}
          crew={drawnCrew}
          visits={drawnVisits}
          now={now}
          crewByObra={crewAtObra}
          ready={!loading && people !== undefined && visits !== undefined}
          fitKey={fitKey}
          focus={focus}
          inset={inset}
          controlsRef={mapControls}
          placing={placing !== null}
          onPlace={place}
          canEdit={canEdit}
          onEditAddress={setEditingAddress}
          onAdjust={startPlacing}
          onResetToAddress={(obra) => void onSetLocation(obra, null)}
        />
      </LazyMapFrame>

      {/* Tudo o que flutua sobre o mapa. Só os controles recebem o clique. */}
      <div
        className={cn(
          "pointer-events-none absolute inset-0 z-[1001] flex gap-3 p-3",
          !wide && "flex-col pb-7"
        )}
      >
        {showsPanel ? (
          <aside
            aria-label="Busca, camadas e lista do mapa"
            className={cn(
              "flex min-h-0 flex-col",
              // No largo o cartão fica solto no canto, e o resto abre espaço
              // para ele (`pl-[22.75rem]`: a largura dele mais o vão).
              wide ? "absolute inset-y-3 left-3 w-[22rem]" : cn("max-w-[26rem]", panelOpen && "flex-1")
            )}
          >
            <MapaPanel
              toolbarRef={measureToolbar}
              loading={loading}
              open={panelOpen}
              onOpenChange={setPanelChoice}
              layers={layers}
              onToggleLayer={(layer) =>
                setLayers((current) => ({ ...current, [layer]: !current[layer] }))
              }
              search={search}
              onSearchChange={changeSearch}
              status={status}
              statusOptions={statusOptions}
              onStatusChange={setStatus}
              placed={filtered.placed}
              unplaced={filtered.unplaced}
              totalPlaced={split.placed.length}
              unplacedOpen={unplacedOpen}
              onUnplacedOpenChange={setUnplacedOpen}
              revealUnplaced={revealUnplaced}
              crew={crew}
              visits={visits}
              now={now}
              showsLive={showsLive}
              crewCountByObra={crewCountByObra}
              canEdit={canEdit}
              placingId={placingId}
              onFocusObra={(obra) => focusOn("obra", obra.projectId)}
              onFocusPerson={(person) => focusOn("person", person.userId)}
              onFocusVisit={(visit) => focusOn("visit", visit.orderId)}
              onEditAddress={setEditingAddress}
              onStartPlacing={startPlacing}
            />
          </aside>
        ) : null}

        {showsRest ? (
          <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col justify-between gap-3", wide && "pb-4")}>
            <div className={cn("flex justify-center", wide && "pl-[22.75rem]")}>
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
              ) : nothingPlaced ? (
                <div
                  role="status"
                  className="pointer-events-auto flex max-w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-card px-3 py-2 text-sm shadow-md"
                >
                  {lookingUpCount > 0 ? (
                    <>
                      <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" />
                      <span className="min-w-0 flex-1">
                        Buscando a posição de {obrasCount(lookingUpCount)} pelo endereço…
                      </span>
                    </>
                  ) : split.unplaced.length === 0 ? (
                    "Nenhuma obra ativa."
                  ) : (
                    <>
                      <span>Nenhuma obra tem posição no mapa ainda.</span>
                      <QuietAction className="text-sm" onClick={showUnplaced}>
                        Ver {split.unplaced.length === 1 ? "a obra" : `as ${split.unplaced.length} obras`}
                      </QuietAction>
                    </>
                  )}
                </div>
              ) : null}
            </div>

            <div className={cn("flex items-end gap-2", wide && panelOpen && "pl-[22.75rem]")}>
              <div className={cn("flex min-w-0 flex-1 gap-2", wide ? "items-end" : "flex-col items-start")}>
                {split.unplaced.length > 0 && !placing ? (
                  <button
                    type="button"
                    onClick={showUnplaced}
                    title="Ver as obras sem posição no mapa"
                    className="pointer-events-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground shadow-md outline-none hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring/45"
                  >
                    {lookingUpCount > 0 ? (
                      <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />
                    ) : null}
                    <span className="tabular-nums">{split.unplaced.length} sem posição</span>
                  </button>
                ) : null}
                <MapLegend
                  statuses={statusesInUse(drawnObras)}
                  showsCrew={drawnCrew.length > 0}
                  showsVisits={drawnVisits.length > 0}
                  showsLive={showsLive}
                  startsOpen={width >= OPEN_LEGEND_MIN_WIDTH}
                />
              </div>
              <MapZoomControls
                canFit={drawnObras.length + drawnCrew.length + drawnVisits.length > 0}
                onFit={() => setFitKey((key) => key + 1)}
                onZoomIn={() => mapControls.current?.zoomIn()}
                onZoomOut={() => mapControls.current?.zoomOut()}
              />
            </div>
          </div>
        ) : null}
      </div>

      <ObraAddressDialog
        obra={editingAddress}
        onSave={onSaveAddress}
        onClose={() => setEditingAddress(null)}
      />
    </div>
  );
}
