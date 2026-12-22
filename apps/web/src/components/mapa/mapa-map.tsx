import type {
  CircleMarker as LeafletCircleMarker,
  Marker as LeafletMarker,
  PopupEvent,
} from "leaflet";
import { useEffect, useImperativeHandle, useMemo, useRef, type Ref, type RefObject } from "react";
import { Marker, Popup, useMap } from "react-leaflet";

import {
  boundsOfPoints,
  DotMarker,
  MapClickHandler,
  OsmMap,
  showBounds,
  type MapInset,
  type MapPosition,
} from "@/components/leaflet/osm-map";
import type { CrewMember, LocatedCrewMember } from "@/lib/mapa/crew";
import { obraStatusColor, type PlacedObra } from "@/lib/mapa/obra-pins";
import { VISIT_COLOR, type VisitPin } from "@/lib/mapa/visits";
import { describePosition } from "@/lib/rh/live-location";
import { LIVE_STATUS_COLOR } from "@/lib/rh/time-clock";
import { cn } from "@/lib/utils";

import { ObraPopup, PersonPopup, VisitPopup } from "./map-popups";
import { obraPinIcon } from "./obra-pin-icon";

/** O que o mapa deve mostrar de perto; `nonce` novo repete o voo para o mesmo alvo. */
export type MapFocus = { kind: "obra" | "person" | "visit"; id: string; nonce: number };

/** O que os botões de zoom da tela (desenhados fora do mapa) pedem a ele. */
export type MapaMapControls = { zoomIn: () => void; zoomOut: () => void };

export type MapaMapProps = {
  /** Obras a desenhar (já filtradas). */
  obras: PlacedObra[];
  /** Pessoas em serviço a desenhar. */
  crew: LocatedCrewMember[];
  /** Check-ins de OS de hoje a desenhar. */
  visits: VisitPin[];
  /** O "agora" que envelhece as posições em tempo real. */
  now: number;
  /** Quem está em serviço em cada obra; `null` para quem não vê o ponto. */
  crewByObra: Map<string, CrewMember[]> | null;
  /** Os dados já chegaram: o mapa enquadra tudo uma vez. */
  ready: boolean;
  /** Mudar este valor enquadra tudo de novo ("Ver tudo"). */
  fitKey: number;
  focus: MapFocus | null;
  /**
   * Faixas do mapa cobertas pelos controles que flutuam sobre ele: o
   * enquadramento, o voo até um alvo e os popups ficam fora delas.
   */
  inset: MapInset;
  controlsRef: Ref<MapaMapControls>;
  /** Modo "clique no mapa para marcar a obra": o clique chama `onPlace`. */
  placing: boolean;
  onPlace: (position: MapPosition) => void;
  canEdit: boolean;
  onEditAddress: (obra: PlacedObra) => void;
  onAdjust: (obra: PlacedObra) => void;
  onResetToAddress: (obra: PlacedObra) => void;
};

type FocusableMarker = LeafletMarker | LeafletCircleMarker;
type MarkerRegistry = RefObject<Map<string, FocusableMarker>>;

const FOCUS_ZOOM = 16;

/** Folga (px) entre o popup e as faixas cobertas pelos controles. */
const POPUP_MARGIN = 10;

function markerKey(kind: MapFocus["kind"], id: string): string {
  return `${kind}:${id}`;
}

/** Enquadra tudo quando os dados chegam e voa até o alvo em foco, abrindo o popup dele. */
function Viewport({
  points,
  ready,
  fitKey,
  focus,
  inset,
  controlsRef,
  placing,
  markers,
}: {
  points: MapPosition[];
  ready: boolean;
  fitKey: number;
  focus: MapFocus | null;
  inset: MapInset;
  controlsRef: Ref<MapaMapControls>;
  placing: boolean;
  markers: MarkerRegistry;
}) {
  const map = useMap();

  // As faixas cobertas mudam quando a lista abre e fecha; quem as usa (o
  // enquadramento, o voo, o popup que abre) lê o valor do momento.
  const insetRef = useRef(inset);
  useEffect(() => {
    insetRef.current = inset;
  }, [inset]);

  useImperativeHandle(
    controlsRef,
    () => ({ zoomIn: () => map.zoomIn(), zoomOut: () => map.zoomOut() }),
    [map]
  );

  // Só enquadra uma vez por `fitKey`: quando uma marcação nova chega, o mapa
  // não tira o usuário de onde ele estava olhando.
  const fittedKey = useRef<number | null>(null);
  useEffect(() => {
    if (!ready || fittedKey.current === fitKey) return;
    fittedKey.current = fitKey;
    map.closePopup();
    showBounds(map, boundsOfPoints(points), insetRef.current);
  }, [map, ready, fitKey, points]);

  useEffect(() => {
    if (!focus) return;
    const marker = markers.current.get(markerKey(focus.kind, focus.id));
    if (!marker) return;
    const zoom = Math.max(map.getZoom(), FOCUS_ZOOM);
    // O alvo vai para o meio da parte livre do mapa, não para debaixo da lista.
    const { top, right, bottom, left } = insetRef.current;
    const target = map.unproject(
      map.project(marker.getLatLng(), zoom).subtract([(left - right) / 2, (top - bottom) / 2]),
      zoom
    );
    const openPopup = () => marker.openPopup();
    map.closePopup();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      map.setView(target, zoom, { animate: false });
      openPopup();
      return;
    }
    map.once("moveend", openPopup);
    map.flyTo(target, zoom, { duration: 0.6 });
    return () => {
      map.off("moveend", openPopup);
    };
  }, [map, focus, markers]);

  // O popup que abre se ajeita fora das faixas cobertas (o Leaflet lê estas
  // opções ao posicionar o conteúdo, logo depois de abrir).
  useEffect(() => {
    const keepClear = ({ popup }: PopupEvent) => {
      const { top, right, bottom, left } = insetRef.current;
      popup.options.autoPanPaddingTopLeft = [left + POPUP_MARGIN, top + POPUP_MARGIN];
      popup.options.autoPanPaddingBottomRight = [right + POPUP_MARGIN, bottom + POPUP_MARGIN];
    };
    map.on("popupopen", keepClear);
    return () => {
      map.off("popupopen", keepClear);
    };
  }, [map]);

  useEffect(() => {
    if (placing) map.closePopup();
  }, [map, placing]);

  // A janela e o menu lateral mudam o tamanho do mapa: o Leaflet precisa saber.
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);

  return null;
}

function ObraMarker({
  obra,
  crew,
  canEdit,
  markers,
  onEditAddress,
  onAdjust,
  onResetToAddress,
}: {
  obra: PlacedObra;
  crew: CrewMember[] | null;
  canEdit: boolean;
  markers: MarkerRegistry;
  onEditAddress: (obra: PlacedObra) => void;
  onAdjust: (obra: PlacedObra) => void;
  onResetToAddress: (obra: PlacedObra) => void;
}) {
  const key = markerKey("obra", obra.projectId);
  return (
    <Marker
      ref={(instance) => {
        if (instance) markers.current.set(key, instance);
        else markers.current.delete(key);
      }}
      position={[obra.latitude, obra.longitude]}
      icon={obraPinIcon(obraStatusColor(obra.status), obra.legacyNumber)}
      title={obra.name}
    >
      <Popup>
        <ObraPopup
          obra={obra}
          crew={crew}
          canEdit={canEdit}
          onEditAddress={() => onEditAddress(obra)}
          onAdjust={() => onAdjust(obra)}
          onResetToAddress={() => onResetToAddress(obra)}
        />
      </Popup>
    </Marker>
  );
}

/**
 * Mapa da tela "Mapa": pins das obras e, para quem vê o ponto, um ponto por
 * pessoa em serviço (com anel quando a posição é em tempo real) e, para quem vê
 * ordens de serviço, um por check-in de hoje. Os botões de
 * zoom são os da tela (`controlsRef`), não os do Leaflet. Só renderiza no
 * cliente (Leaflet depende de `window`).
 */
export default function MapaMap({
  obras,
  crew,
  visits,
  now,
  crewByObra,
  ready,
  fitKey,
  focus,
  inset,
  controlsRef,
  placing,
  onPlace,
  canEdit,
  onEditAddress,
  onAdjust,
  onResetToAddress,
}: MapaMapProps) {
  const markers = useRef(new Map<string, FocusableMarker>());
  const points = useMemo<MapPosition[]>(() => [...obras, ...crew, ...visits], [obras, crew, visits]);

  return (
    // No modo de marcar, o cursor vira mira e os marcadores deixam de receber
    // o clique, que vai inteiro para o mapa.
    <div
      className={cn(
        "size-full",
        placing &&
          "[&_.leaflet-container]:cursor-crosshair! [&_.leaflet-interactive]:pointer-events-none!"
      )}
    >
      <OsmMap className="size-full" scrollWheelZoom zoomControl={false}>
        {placing ? <MapClickHandler onPick={onPlace} /> : null}

        {crew.map((person) => {
          const key = markerKey("person", person.userId);
          const position = describePosition(person, now);
          return (
            <DotMarker
              // Chave por tipo de posição: ao ganhar ou perder o anel, o ponto
              // é redesenhado por cima dele.
              key={`${person.userId}:${person.live ? "live" : "punch"}`}
              ref={(instance) => {
                if (instance) markers.current.set(key, instance);
                else markers.current.delete(key);
              }}
              latitude={person.latitude}
              longitude={person.longitude}
              color={LIVE_STATUS_COLOR[person.status]}
              live={position?.source === "live" ? position.age : undefined}
            >
              <Popup>
                <PersonPopup person={person} now={now} />
              </Popup>
            </DotMarker>
          );
        })}

        {visits.map((visit) => {
          const key = markerKey("visit", visit.orderId);
          return (
            <DotMarker
              // A visita que termina muda de tamanho: o ponto é redesenhado.
              key={`${visit.orderId}:${visit.checkOutAt === null ? "open" : "done"}`}
              ref={(instance) => {
                if (instance) markers.current.set(key, instance);
                else markers.current.delete(key);
              }}
              latitude={visit.latitude}
              longitude={visit.longitude}
              color={VISIT_COLOR}
              dimmed={visit.checkOutAt !== null}
            >
              <Popup>
                <VisitPopup visit={visit} />
              </Popup>
            </DotMarker>
          );
        })}

        {obras.map((obra) => (
          <ObraMarker
            key={obra.projectId}
            obra={obra}
            crew={crewByObra ? (crewByObra.get(obra.projectId) ?? []) : null}
            canEdit={canEdit}
            markers={markers}
            onEditAddress={onEditAddress}
            onAdjust={onAdjust}
            onResetToAddress={onResetToAddress}
          />
        ))}

        <Viewport
          points={points}
          ready={ready}
          fitKey={fitKey}
          focus={focus}
          inset={inset}
          controlsRef={controlsRef}
          placing={placing}
          markers={markers}
        />
      </OsmMap>
    </div>
  );
}
