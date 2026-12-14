import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import type { LatLngBoundsExpression } from "leaflet";
import { useEffect, useMemo, useRef, useState } from "react";
import { Circle, Popup, Tooltip, useMap } from "react-leaflet";

import {
  boundsOfPoints,
  DotMarker,
  MapClickHandler,
  OsmMap,
  showBounds,
} from "@/components/leaflet/osm-map";

import { PunchPhotoButton } from "./punch-photo";

/** Ponto no mapa (uma marcação ou a posição atual de uma pessoa). */
export type MapMarker = {
  id: string;
  /** Agrupa marcadores da mesma pessoa (usuário) para destaque. */
  groupId: string;
  latitude: number;
  longitude: number;
  color: string;
  title: string;
  lines: string[];
  /** Marcação com foto (aberta sob demanda). */
  photoPunchId?: Id<"clockPunches"> | null;
  /** Posição em tempo real (localização em serviço): ganha um anel; `stale` é a antiga. */
  live?: "fresh" | "stale";
};

/** Cerca do ponto de uma obra. */
export type MapWorksite = {
  projectId: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  /** Texto curto exibido no tooltip (ex.: "3 pessoas hoje"). */
  caption: string;
  /** Realça a cerca (ex.: obra selecionada). */
  highlighted?: boolean;
};

export type TimeClockMapProps = {
  markers: MapMarker[];
  worksites: MapWorksite[];
  /** Grupo (pessoa) em destaque: os demais pontos ficam esmaecidos. */
  highlightGroupId?: string | null;
  /** Cerca em foco: o mapa centraliza nela. */
  focusWorksiteId?: string | null;
  /** Clique no mapa (ex.: escolher o centro de uma cerca). */
  onPick?: (position: { latitude: number; longitude: number }) => void;
  /** Com `onPick`: mudar este valor recentraliza o mapa (centro digitado ou vindo do GPS). */
  recenterKey?: number;
  /**
   * Com isto, o mapa só enquadra tudo de novo quando o valor muda, e não a
   * cada mudança dos marcadores: posições em tempo real se mexem e envelhecem
   * sem tirar o mapa de onde o usuário está olhando.
   */
  frameKey?: string;
  className?: string;
};

function FitBounds({
  bounds,
  focus,
  once,
  recenterKey,
}: {
  bounds: LatLngBoundsExpression | null;
  focus: { latitude: number; longitude: number; radius: number } | null;
  /**
   * Ajusta só até haver algo para mostrar (ex.: ao escolher o centro de uma
   * cerca, o mapa não pula de volta a cada clique nem perde o zoom do usuário).
   */
  once: boolean;
  recenterKey: number | undefined;
}) {
  const map = useMap();
  const fitted = useRef(false);
  const lastRecenterKey = useRef(recenterKey);
  useEffect(() => {
    const recentering = recenterKey !== lastRecenterKey.current;
    lastRecenterKey.current = recenterKey;
    if (once && fitted.current && !recentering) return;
    fitted.current = Boolean(focus || bounds);
    if (focus) {
      const zoom = focus.radius > 400 ? 15 : focus.radius > 150 ? 16 : 17;
      map.flyTo([focus.latitude, focus.longitude], zoom, { duration: 0.6 });
      return;
    }
    showBounds(map, bounds);
  }, [map, bounds, focus, once, recenterKey]);
  return null;
}

/**
 * Mapa compartilhado do ponto: cercas das obras como círculos e marcadores
 * coloridos. Só renderiza no cliente (Leaflet depende de `window`).
 */
export default function TimeClockMap({
  markers,
  worksites,
  highlightGroupId,
  focusWorksiteId,
  onPick,
  recenterKey,
  frameKey,
  className,
}: TimeClockMapProps) {
  const currentBounds = useMemo(
    () => boundsOfPoints([...worksites, ...markers]),
    [markers, worksites]
  );
  // Com `frameKey`, o enquadramento fica congelado no que havia quando a
  // chave mudou pela última vez.
  const [framed, setFramed] = useState({ key: frameKey, bounds: currentBounds });
  if (framed.key !== frameKey) setFramed({ key: frameKey, bounds: currentBounds });
  const bounds = frameKey === undefined ? currentBounds : framed.bounds;

  const focus = useMemo(() => {
    if (focusWorksiteId === null || focusWorksiteId === undefined) return null;
    const worksite = worksites.find((w) => w.projectId === focusWorksiteId);
    return worksite
      ? { latitude: worksite.latitude, longitude: worksite.longitude, radius: worksite.radiusMeters }
      : null;
  }, [focusWorksiteId, worksites]);

  return (
    <OsmMap className={className ?? "h-[360px] w-full rounded-md"}>
      <FitBounds bounds={bounds} focus={focus} once={Boolean(onPick)} recenterKey={recenterKey} />
      {onPick ? <MapClickHandler onPick={onPick} /> : null}

      {worksites.map((worksite) => (
        <Circle
          key={worksite.projectId}
          center={[worksite.latitude, worksite.longitude]}
          radius={Math.max(worksite.radiusMeters, 20)}
          pathOptions={{
            color: "#0f766e",
            weight: worksite.highlighted ? 3 : 1.5,
            fillColor: "#14b8a6",
            fillOpacity: worksite.highlighted ? 0.28 : 0.12,
          }}
        >
          <Tooltip direction="top" sticky>
            <strong>{worksite.name}</strong>
            <div>
              {worksite.caption} · raio {Math.round(worksite.radiusMeters)} m
            </div>
          </Tooltip>
        </Circle>
      ))}

      {markers.map((marker) => (
        <DotMarker
          // Chave por tipo de posição: ao ganhar ou perder o anel, o ponto é
          // redesenhado por cima dele.
          key={`${marker.id}:${marker.live ? "live" : "punch"}`}
          latitude={marker.latitude}
          longitude={marker.longitude}
          color={marker.color}
          live={marker.live}
          dimmed={
            highlightGroupId !== null &&
            highlightGroupId !== undefined &&
            marker.groupId !== highlightGroupId
          }
        >
          <Popup>
            <div className="space-y-1 text-sm">
              <div className="font-semibold">{marker.title}</div>
              {marker.lines.map((line, index) => (
                <div key={index}>{line}</div>
              ))}
              {marker.photoPunchId ? (
                <PunchPhotoButton punchId={marker.photoPunchId} personName={marker.title} />
              ) : null}
            </div>
          </Popup>
        </DotMarker>
      ))}
    </OsmMap>
  );
}
