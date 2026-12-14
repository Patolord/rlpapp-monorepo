import { api } from "@rlpapp/backend/convex/_generated/api";
import { errorMessage } from "@rlpapp/shared/errors";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";

import type { MapPosition } from "@/components/leaflet/osm-map";
import { useCan } from "@/hooks/use-can";
import { useNow } from "@/hooks/use-now";
import type { ObraPin } from "@/lib/mapa/obra-pins";
import { todayDateKey } from "@/lib/rh/time-clock";

import { MapaWorkspace } from "./mapa-workspace";

/**
 * Mapa das obras ativas e, para quem vê o ponto, de quem está em serviço
 * agora. A posição de cada pessoa é a da última marcação de ponto de hoje: o
 * sistema não rastreia ninguém continuamente.
 */
export function MapaPage() {
  const canEdit = useCan("obras.write");
  const canSeeCrew = useCan("rh.ponto.read");
  const today = todayDateKey(new Date(useNow()));

  const pins = useQuery(api.projects.listMapPins);
  const live = useQuery(api.timeClock.getLiveStatus, canSeeCrew ? { date: today } : "skip");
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
      people={canSeeCrew ? live?.people : null}
      canEdit={canEdit}
      onSetLocation={handleSetLocation}
      onLocateByAddress={handleLocateByAddress}
    />
  );
}
