import type {
  CircleMarker as LeafletCircleMarker,
  Marker as LeafletMarker,
  PopupOptions,
} from "leaflet";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { Marker, Popup, useMap } from "react-leaflet";

import {
  boundsOfPoints,
  DotMarker,
  MapClickHandler,
  OsmMap,
  showBounds,
  type MapPosition,
} from "@/components/leaflet/osm-map";
import type { CrewMember, LocatedCrewMember } from "@/lib/mapa/crew";
import { obraStatusColor, type PlacedObra } from "@/lib/mapa/obra-pins";
import { describePosition } from "@/lib/rh/live-location";
import { LIVE_STATUS_COLOR } from "@/lib/rh/time-clock";
import { cn } from "@/lib/utils";

import { ObraPopup, PersonPopup } from "./map-popups";
import { obraPinIcon } from "./obra-pin-icon";

/** O que o mapa deve mostrar de perto; `nonce` novo repete o voo para o mesmo alvo. */
export type MapFocus = { kind: "obra" | "person"; id: string; nonce: number };

export type MapaMapProps = {
  /** Obras a desenhar (já filtradas). */
  obras: PlacedObra[];
  /** Pessoas em serviço a desenhar. */
  crew: LocatedCrewMember[];
  /** O "agora" que envelhece as posições em tempo real. */
  now: number;
  /** Quem está em serviço em cada obra; `null` para quem não vê o ponto. */
  crewByObra: Map<string, CrewMember[]> | null;
  /** Os dados já chegaram: o mapa enquadra tudo uma vez. */
  ready: boolean;
  /** Mudar este valor enquadra tudo de novo ("Ver tudo"). */
  fitKey: number;
  focus: MapFocus | null;
  /** Modo "clique no mapa para marcar a obra": o clique chama `onPlace`. */
  placing: boolean;
  onPlace: (position: MapPosition) => void;
  canEdit: boolean;
  onAdjust: (obra: PlacedObra) => void;
  onResetToAddress: (obra: PlacedObra) => void;
};

type FocusableMarker = LeafletMarker | LeafletCircleMarker;
type MarkerRegistry = RefObject<Map<string, FocusableMarker>>;

const FOCUS_ZOOM = 16;

// Ao abrir, o popup não fica debaixo dos botões de zoom e de "ver tudo".
const POPUP_PAN = {
  autoPanPaddingTopLeft: [50, 10],
  autoPanPaddingBottomRight: [10, 10],
} satisfies PopupOptions;

function markerKey(kind: MapFocus["kind"], id: string): string {
  return `${kind}:${id}`;
}

/** Enquadra tudo quando os dados chegam e voa até o alvo em foco, abrindo o popup dele. */
function Viewport({
  points,
  ready,
  fitKey,
  focus,
  placing,
  markers,
}: {
  points: MapPosition[];
  ready: boolean;
  fitKey: number;
  focus: MapFocus | null;
  placing: boolean;
  markers: MarkerRegistry;
}) {
  const map = useMap();

  // Só enquadra uma vez por `fitKey`: quando uma marcação nova chega, o mapa
  // não tira o usuário de onde ele estava olhando.
  const fittedKey = useRef<number | null>(null);
  useEffect(() => {
    if (!ready || fittedKey.current === fitKey) return;
    fittedKey.current = fitKey;
    map.closePopup();
    showBounds(map, boundsOfPoints(points));
  }, [map, ready, fitKey, points]);

  useEffect(() => {
    if (!focus) return;
    const marker = markers.current.get(markerKey(focus.kind, focus.id));
    if (!marker) return;
    const target = marker.getLatLng();
    const zoom = Math.max(map.getZoom(), FOCUS_ZOOM);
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

  useEffect(() => {
    if (placing) map.closePopup();
  }, [map, placing]);

  // O painel ao lado abre e fecha: o Leaflet precisa saber do tamanho novo.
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
  onAdjust,
  onResetToAddress,
}: {
  obra: PlacedObra;
  crew: CrewMember[] | null;
  canEdit: boolean;
  markers: MarkerRegistry;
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
      <Popup {...POPUP_PAN}>
        <ObraPopup
          obra={obra}
          crew={crew}
          canEdit={canEdit}
          onAdjust={() => onAdjust(obra)}
          onResetToAddress={() => onResetToAddress(obra)}
        />
      </Popup>
    </Marker>
  );
}

/**
 * Mapa da tela "Mapa": pins das obras e, para quem vê o ponto, um ponto por
 * pessoa em serviço (com anel quando a posição é em tempo real). Só renderiza
 * no cliente (Leaflet depende de `window`).
 */
export default function MapaMap({
  obras,
  crew,
  now,
  crewByObra,
  ready,
  fitKey,
  focus,
  placing,
  onPlace,
  canEdit,
  onAdjust,
  onResetToAddress,
}: MapaMapProps) {
  const markers = useRef(new Map<string, FocusableMarker>());
  const points = useMemo<MapPosition[]>(() => [...obras, ...crew], [obras, crew]);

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
      <OsmMap className="size-full" scrollWheelZoom>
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
              <Popup {...POPUP_PAN}>
                <PersonPopup person={person} now={now} />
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
            onAdjust={onAdjust}
            onResetToAddress={onResetToAddress}
          />
        ))}

        <Viewport
          points={points}
          ready={ready}
          fitKey={fitKey}
          focus={focus}
          placing={placing}
          markers={markers}
        />
      </OsmMap>
    </div>
  );
}
