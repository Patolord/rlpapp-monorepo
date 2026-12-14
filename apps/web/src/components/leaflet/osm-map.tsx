import "leaflet/dist/leaflet.css";

import type {
  CircleMarker as LeafletCircleMarker,
  LatLngBoundsExpression,
  Map as LeafletMap,
} from "leaflet";
import type { ReactNode, Ref } from "react";
import { CircleMarker, MapContainer, TileLayer, useMapEvents } from "react-leaflet";

// Base dos mapas do dashboard (Leaflet sobre OpenStreetMap). O Leaflet depende
// de `window`: importe este módulo só de um componente carregado com `lazy`
// dentro de `LazyMapFrame`.

export type MapPosition = { latitude: number; longitude: number };

// Centro de São Paulo como fallback quando não há nada para mostrar.
export const FALLBACK_CENTER: [number, number] = [-23.55052, -46.633308];
const FALLBACK_ZOOM = 11;

/** Área que enquadra os pontos; um ponto só ganha uma margem em volta. */
export function boundsOfPoints(points: MapPosition[]): LatLngBoundsExpression | null {
  if (points.length === 0) return null;
  if (points.length === 1) {
    const { latitude, longitude } = points[0]!;
    return [
      [latitude - 0.005, longitude - 0.005],
      [latitude + 0.005, longitude + 0.005],
    ];
  }
  return points.map((point) => [point.latitude, point.longitude] as [number, number]);
}

/** Faixas do mapa (px) cobertas por controles que flutuam sobre ele. */
export type MapInset = { top: number; right: number; bottom: number; left: number };

const FIT_PADDING = 32;

/**
 * Enquadra a área no mapa; sem área, volta ao centro padrão. `inset` deixa de
 * fora do enquadramento as faixas cobertas por controles sobre o mapa.
 */
export function showBounds(
  map: LeafletMap,
  bounds: LatLngBoundsExpression | null,
  inset?: MapInset
): void {
  if (bounds) {
    map.fitBounds(bounds, {
      paddingTopLeft: [FIT_PADDING + (inset?.left ?? 0), FIT_PADDING + (inset?.top ?? 0)],
      paddingBottomRight: [FIT_PADDING + (inset?.right ?? 0), FIT_PADDING + (inset?.bottom ?? 0)],
      maxZoom: 16,
    });
  } else {
    map.setView(FALLBACK_CENTER, FALLBACK_ZOOM);
  }
}

/** Mapa com os tiles e a atribuição do OpenStreetMap; as camadas vêm em `children`. */
export function OsmMap({
  className,
  scrollWheelZoom = false,
  zoomControl = true,
  children,
}: {
  className: string;
  scrollWheelZoom?: boolean;
  /** `false` tira os botões de zoom do Leaflet (a tela desenha os dela). */
  zoomControl?: boolean;
  children: ReactNode;
}) {
  return (
    <MapContainer
      center={FALLBACK_CENTER}
      zoom={FALLBACK_ZOOM}
      scrollWheelZoom={scrollWheelZoom}
      zoomControl={zoomControl}
      className={className}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {children}
    </MapContainer>
  );
}

/** Clique no mapa (ex.: escolher o centro de uma cerca ou a posição de uma obra). */
export function MapClickHandler({ onPick }: { onPick: (position: MapPosition) => void }) {
  useMapEvents({
    click(event) {
      onPick({ latitude: event.latlng.lat, longitude: event.latlng.lng });
    },
  });
  return null;
}

/**
 * Ponto redondo colorido com contorno branco (uma pessoa ou uma marcação),
 * desenhado em vetor: não usa as imagens do ícone padrão do Leaflet.
 *
 * `live` marca uma posição em tempo real (localização em serviço) com um anel
 * em volta do ponto; `stale` é a que não se atualiza há um tempo: anel
 * tracejado e ponto esmaecido. Sem `live`, o ponto é uma posição pontual (a de
 * uma marcação). O desenho da legenda é o `PositionSwatch`.
 */
export function DotMarker({
  latitude,
  longitude,
  color,
  dimmed = false,
  live,
  ref,
  children,
}: MapPosition & {
  color: string;
  /** Menor e esmaecido (ex.: quando outro grupo está em destaque). */
  dimmed?: boolean;
  live?: "fresh" | "stale";
  ref?: Ref<LeafletCircleMarker>;
  children?: ReactNode;
}) {
  const stale = live === "stale";
  return (
    <>
      {live && !dimmed ? (
        // O anel não recebe clique: quem abre o popup é o ponto.
        <CircleMarker
          center={[latitude, longitude]}
          radius={12}
          interactive={false}
          pathOptions={{
            color,
            weight: stale ? 1.5 : 2,
            opacity: stale ? 0.6 : 1,
            dashArray: stale ? "3 4" : undefined,
            fillColor: color,
            fillOpacity: stale ? 0.06 : 0.25,
          }}
        />
      ) : null}
      <CircleMarker
        ref={ref}
        center={[latitude, longitude]}
        radius={dimmed ? 4 : 7}
        pathOptions={{
          color: "#ffffff",
          weight: 1.5,
          fillColor: color,
          fillOpacity: dimmed ? 0.25 : stale ? 0.45 : 0.95,
        }}
      >
        {children}
      </CircleMarker>
    </>
  );
}
