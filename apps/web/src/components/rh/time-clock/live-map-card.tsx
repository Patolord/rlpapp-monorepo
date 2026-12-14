import { lazy, useMemo } from "react";

import { LazyMapFrame } from "@/components/leaflet/lazy-map-frame";
import { PositionSwatch } from "@/components/leaflet/position-swatch";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  describePosition,
  positionLine,
  withLivePositions,
  type LiveLocationRow,
} from "@/lib/rh/live-location";
import { formatTime, LIVE_STATUS_COLOR, LIVE_STATUS_LABEL, type LiveStatus } from "@/lib/rh/time-clock";

import type { LiveData, LiveWorksite, ProjectId, UserId } from "./live-person";

const TimeClockMap = lazy(() => import("./time-clock-map"));

/**
 * Mapa ao vivo: a posição de cada pessoa (em tempo real para quem compartilha
 * a localização em serviço, a da última marcação para os demais) e as cercas
 * das obras.
 */
export function LiveMapCard({
  live,
  liveLocations,
  now,
  focusedWorksite,
  selectedPerson,
  selectedWorksite,
  onShowAll,
}: {
  live: LiveData | undefined;
  /**
   * Posições em tempo real de quem está em serviço; `null` para quem não pode
   * ver a localização em serviço, `undefined` enquanto carrega.
   */
  liveLocations: LiveLocationRow[] | null | undefined;
  /** O "agora" que envelhece o "há 3 min". */
  now: number;
  focusedWorksite: LiveWorksite | null;
  selectedPerson: UserId | null;
  selectedWorksite: ProjectId | null;
  onShowAll: () => void;
}) {
  const markers = useMemo(
    () =>
      withLivePositions(live?.people ?? [], liveLocations ?? []).flatMap((p) => {
        const position = describePosition(p, now);
        if (p.latitude === null || p.longitude === null || p.status === "absent" || !position) {
          return [];
        }
        return {
          id: p.userId,
          groupId: p.userId,
          latitude: p.latitude,
          longitude: p.longitude,
          color: LIVE_STATUS_COLOR[p.status],
          title: p.name,
          lines: [
            `${LIVE_STATUS_LABEL[p.status]} desde ${formatTime(p.since)}`,
            p.projectName
              ? `${p.locationExact ? "Em" : "Perto de"} ${p.projectName}`
              : "Fora de cerca",
            positionLine(position),
          ],
          photoPunchId: p.photoPunchId,
          live: position.source === "live" ? position.age : undefined,
        };
      }),
    [live, liveLocations, now]
  );

  // O mapa enquadra tudo de novo a cada marcação (como sempre) e quando alguém
  // começa ou deixa de compartilhar, mas não a cada posição nova nem a cada
  // tique do relógio.
  const frameKey = useMemo(
    () =>
      [
        ...(live?.worksites ?? []).map((w) => w.projectId),
        ...(live?.people ?? []).map((p) => `${p.userId}:${p.status}:${p.since}`),
        ...(liveLocations ?? []).map((row) => row.userId),
      ].join("|"),
    [live, liveLocations]
  );

  const mapWorksites = useMemo(
    () =>
      (live?.worksites ?? []).map((w) => ({
        projectId: w.projectId,
        name: w.name,
        latitude: w.latitude,
        longitude: w.longitude,
        radiusMeters: w.radiusMeters,
        caption: `${w.onSite} agora${w.lunch ? ` · ${w.lunch} em almoço` : ""}`,
        highlighted: w.projectId === selectedWorksite,
      })),
    [live, selectedWorksite]
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          {focusedWorksite ? `Mapa · ${focusedWorksite.name}` : "Mapa agora"}
        </CardTitle>
        {focusedWorksite ? (
          <CardAction>
            <Button variant="ghost" size="xs" onClick={onShowAll}>
              Ver tudo
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        <LazyMapFrame className="h-[420px]">
          <TimeClockMap
            markers={markers}
            worksites={mapWorksites}
            highlightGroupId={selectedPerson}
            focusWorksiteId={selectedWorksite}
            frameKey={frameKey}
            className="h-[420px] w-full rounded-md"
          />
        </LazyMapFrame>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {(["on_site", "lunch", "away", "left"] as LiveStatus[]).map((status) => (
            <span key={status} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block size-2.5 rounded-full"
                style={{ backgroundColor: LIVE_STATUS_COLOR[status] }}
              />
              {LIVE_STATUS_LABEL[status]}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block size-3 rounded-full border-[1.5px] border-[#0f766e] bg-[#14b8a6]/15" />
            Cerca da obra
          </span>
        </div>
        {liveLocations === null ? (
          <p className="text-xs text-muted-foreground/80">
            Posição = GPS da última marcação de cada pessoa
          </p>
        ) : (
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground/80">
            <span className="inline-flex items-center gap-1.5">
              <PositionSwatch kind="live" color={LIVE_STATUS_COLOR.on_site} />
              Com anel: posição em tempo real de quem compartilha a localização em serviço
            </span>
            <span className="inline-flex items-center gap-1.5">
              <PositionSwatch kind="punch" color={LIVE_STATUS_COLOR.on_site} />
              Sem anel: GPS da última marcação
            </span>
          </p>
        )}
      </CardContent>
    </Card>
  );
}
