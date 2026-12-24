import { api } from "@rlpapp/backend/convex/_generated/api";
import { errorMessage } from "@rlpapp/shared/errors";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";

import type { MapPosition } from "@/components/leaflet/osm-map";
import { useCan } from "@/hooks/use-can";
import { usePackedQuery } from "@/hooks/use-packed-query";
import { useNowEvery } from "@/hooks/use-now-every";
import { lookupsToRequest, type ObraPin } from "@/lib/mapa/obra-pins";
import { dayRange, visitPins } from "@/lib/mapa/visits";
import { LIVE_LOCATION_CLOCK_MS, withLivePositions } from "@/lib/rh/live-location";
import { todayDateKey } from "@/lib/rh/time-clock";

import { MapaWorkspace } from "./mapa-workspace";

/**
 * Mapa das obras ativas e, para quem vê o ponto, de quem está em serviço
 * agora. O pin de cada obra vem sozinho do endereço dela (a tela só avisa o
 * servidor das buscas que faltam). A posição de cada pessoa é a da última
 * marcação de ponto de hoje; quem pode ver a localização em serviço enxerga,
 * no lugar dela, a última posição que o app de quem compartilha enviou. Quem
 * vê ordens de serviço enxerga também os check-ins de hoje.
 */
export function MapaPage() {
  const canEdit = useCan("obras.write");
  const canSeeCrew = useCan("rh.ponto.read");
  const canSeeLive = useCan("rh.ponto.localizacao") && canSeeCrew;
  const now = useNowEvery(LIVE_LOCATION_CLOCK_MS);
  const today = todayDateKey(new Date(now));

  const pins = usePackedQuery(api.projects.listMapPins, {});
  const live = usePackedQuery(api.timeClock.getLiveStatus, canSeeCrew ? { date: today } : "skip");
  const liveLocations = useQuery(api.timeClockLocation.listLive, canSeeLive ? {} : "skip");
  // Até as posições em tempo real chegarem, todos ficam na última marcação.
  const people = useMemo(
    () => (live ? withLivePositions(live.people, liveLocations ?? []) : undefined),
    [live, liveLocations]
  );
  const canSeeOrders = useCan("ordens.read");
  const orders = usePackedQuery(api.serviceOrders.list, canSeeOrders ? dayRange(today) : "skip");
  const visits = useMemo(() => (orders ? visitPins(orders.orders) : undefined), [orders]);
  const setLocation = useMutation(api.projects.setLocation);
  const updateProject = useMutation(api.projects.update);
  const locateByAddress = useMutation(api.projects.locateByAddress);

  // Sem botão e sem aviso: ao abrir, a tela pede as buscas de endereço que
  // faltam (ou falharam); depois, só as de obras que aparecerem fora da fila.
  const requestedLookups = useRef(new Set<string>());
  const opened = useRef(false);
  useEffect(() => {
    if (!pins) return;
    const pending = lookupsToRequest(pins, requestedLookups.current, !opened.current);
    opened.current = true;
    if (pending.length === 0) return;
    for (const key of pending) requestedLookups.current.add(key);
    locateByAddress({}).catch((error: unknown) => {
      console.error("Não foi possível pedir a busca dos endereços das obras.", error);
    });
  }, [pins, locateByAddress]);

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

  return (
    <MapaWorkspace
      pins={pins}
      people={canSeeCrew ? people : null}
      visits={canSeeOrders ? visits : null}
      now={now}
      showsLive={canSeeLive}
      canEdit={canEdit}
      onSetLocation={handleSetLocation}
      onSaveAddress={(obra, address) => updateProject({ projectId: obra.projectId, address })}
    />
  );
}
