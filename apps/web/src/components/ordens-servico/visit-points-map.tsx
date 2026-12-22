import { useEffect } from "react";
import { Popup, useMap } from "react-leaflet";

import { boundsOfPoints, DotMarker, OsmMap, showBounds } from "@/components/leaflet/osm-map";
import { SERVICE_ORDER_STATUS_COLOR } from "@/lib/engenharia/service-orders";

export type VisitMapPoint = { label: string; latitude: number; longitude: number };

function FitPoints({ points }: { points: VisitMapPoint[] }) {
  const map = useMap();
  useEffect(() => showBounds(map, boundsOfPoints(points)), [map, points]);
  return null;
}

/** Onde o técnico fez check-in e check-out. Só no cliente (Leaflet usa `window`). */
export default function VisitPointsMap({ points }: { points: VisitMapPoint[] }) {
  return (
    <OsmMap className="size-full rounded-lg">
      {points.map((point, index) => (
        <DotMarker
          key={point.label}
          latitude={point.latitude}
          longitude={point.longitude}
          color={SERVICE_ORDER_STATUS_COLOR[index === 0 ? "in_progress" : "completed"]}
        >
          <Popup>{point.label}</Popup>
        </DotMarker>
      ))}
      <FitPoints points={points} />
    </OsmMap>
  );
}
