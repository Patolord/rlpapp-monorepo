import { api } from "@rlpapp/backend/convex/_generated/api";
import { errorMessage } from "@rlpapp/shared/errors";
import { useMutation, useQuery } from "convex/react";
import { useMemo } from "react";
import { toast } from "sonner";

import type { MapPosition } from "@/components/leaflet/osm-map";
import { useCan } from "@/hooks/use-can";
import { useNowEvery } from "@/hooks/use-now-every";
import type { ObraPin } from "@/lib/mapa/obra-pins";
import { LIVE_LOCATION_CLOCK_MS, withLivePositions } from "@/lib/rh/live-location";
import { todayDateKey } from "@/lib/rh/time-clock";

import { MapaWorkspace } from "./mapa-workspace";

/**
 * Mapa das obras ativas e, para quem vê o ponto, de quem está em serviço
 * agora. A posição de cada pessoa é a da última marcação de ponto de hoje;
 * quem pode ver a localização em serviço enxerga, no lugar dela, a última
 * posição que o app de quem compartilha enviou.
 */
export function MapaPage() {
  const canEdit = useCan("obras.write");
  const canSeeCrew = useCan("rh.ponto.read");
  const canSeeLive = useCan("rh.ponto.localizacao") && canSeeCrew;
  const now = useNowEvery(LIVE_LOCATION_CLOCK_MS);
  const today = todayDateKey(new Date(now));

  const pins = useQuery(api.projects.listMapPins);
  const live = useQuery(api.timeClock.getLiveStatus, canSeeCrew ? { date: today } : "skip");
  const liveLocations = useQuery(api.timeClockLocation.listLive, canSeeLive ? {} : "skip");
  // Até as posições em tempo real chegarem, todos ficam na última marcação.
  const people = useMemo(
    () => (live ? withLivePositions(live.people, liveLocations ?? []) : undefined),
    [live, liveLocations]
  );
  const setLocation = useMutation(api.projects.setLocation);
  const locateByAddress = useMutation(api.projects.locateByAddress);

  async function handleSetLocation(obra: ObraPin, position: MapPosition | null) {
    try {
      await setLocation({ projectId: obra.projectId, position });
      toast.success(
        position
          ? `Posição de ${obra.name} salva.`
          : `${obra.name} voltou a ser localizada pelo endereço.`
      );
    } catch (error) {
      toast.error(errorMessage(error, "Não foi possível salvar a posição da obra."));
    }
  }

  async function handleLocateByAddress() {
    try {
      const { scheduled } = await locateByAddress({});
      if (scheduled === 0) {
        toast.info("Nenhuma obra com endereço está fora do mapa.");
      } else {
        toast.success(
          scheduled === 1
            ? "1 obra na fila de busca. A posição aparece em instantes."
            : `${scheduled} obras na fila de busca. As posições aparecem aos poucos, uma a cada poucos segundos.`
        );
      }
    } catch (error) {
      toast.error(errorMessage(error, "Não foi possível iniciar a busca pelo endereço."));
    }
  }

  return (
    <MapaWorkspace
      pins={pins}
      people={canSeeCrew ? people : null}
      now={now}
      showsLive={canSeeLive}
      canEdit={canEdit}
      onSetLocation={handleSetLocation}
      onLocateByAddress={handleLocateByAddress}
    />
  );
}
