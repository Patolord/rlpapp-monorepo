import { useAuth } from "@clerk/expo";

import { LocationSharingBoundary } from "@/components/ponto/location-sharing-boundary";
import { useLocationSharingSync } from "@/lib/use-location-sharing";

function Sync() {
  useLocationSharingSync();
  return null;
}

/**
 * Localização em serviço: liga e desliga o compartilhamento conforme o dia de
 * quem bate ponto. Fica na raiz porque o compartilhamento segue de pé fora da
 * tela de ponto, e porque a tarefa em segundo plano (`lib/location-sharing.ts`)
 * precisa ser definida na abertura do app.
 */
export function LocationSharingSync() {
  const { userId } = useAuth();
  return (
    <LocationSharingBoundary resetKey={userId ?? null}>
      <Sync />
    </LocationSharingBoundary>
  );
}
