import { divIcon } from "leaflet";
import { useEffect, useMemo } from "react";
import { Marker, Polyline, Popup, useMap } from "react-leaflet";

import { boundsOfPoints, OsmMap, showBounds } from "@/components/leaflet/osm-map";
import type { TechnicianRoute } from "@/lib/engenharia/day-routes";

/** Pino redondo com a vez da visita, na cor do técnico. */
function turnIcon(turn: number, color: string) {
  return divIcon({
    className: "",
    iconSize: [26, 26],
    html: `<div style="width:26px;height:26px;border-radius:13px;border:2px solid #fff;background:${color};color:#fff;font:600 12px/22px sans-serif;text-align:center;box-shadow:0 1px 3px rgb(0 0 0/.4)">${turn}</div>`,
  });
}

function FitRoutes({ points }: { points: { latitude: number; longitude: number }[] }) {
  const map = useMap();
  useEffect(() => showBounds(map, boundsOfPoints(points)), [map, points]);
  return null;
}

/** O caminho de cada técnico no mapa. Só no cliente (Leaflet usa `window`). */
export default function DayRouteMap({ routes }: { routes: TechnicianRoute[] }) {
  const points = useMemo(
    () =>
      routes.flatMap((route) =>
        route.stops.flatMap(({ position }) =>
          position ? [{ latitude: position.lat, longitude: position.lng }] : []
        )
      ),
    [routes]
  );
  return (
    <OsmMap className="size-full rounded-lg">
      {routes.map((route) => (
        <Polyline
          key={route.technicianId ?? "none"}
          positions={route.stops.flatMap(({ position }) =>
            position ? [[position.lat, position.lng] as [number, number]] : []
          )}
          pathOptions={{
            color: route.color,
            weight: 3,
            opacity: route.technicianId ? 0.7 : 0,
            dashArray: "6 6",
          }}
        />
      ))}
      {routes.flatMap((route) =>
        route.stops.map((stop, index) =>
          stop.position ? (
            <Marker
              key={stop._id}
              position={[stop.position.lat, stop.position.lng]}
              icon={turnIcon(index + 1, route.color)}
              title={stop.customerName}
            >
              <Popup>
                {stop.customerName}
                <br />
                {route.name}
              </Popup>
            </Marker>
          ) : null
        )
      )}
      <FitRoutes points={points} />
    </OsmMap>
  );
}
