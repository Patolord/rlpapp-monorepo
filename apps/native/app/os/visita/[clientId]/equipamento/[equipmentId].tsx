import { useLocalSearchParams } from "expo-router";

import { EquipmentCheckView } from "@/components/ordens-servico/equipment-check-view";

export default function EquipmentCheckScreen() {
  const { clientId, equipmentId } = useLocalSearchParams<{ clientId: string; equipmentId: string }>();
  // Uma tela por equipamento: "Próximo" volta ao topo da lista.
  return <EquipmentCheckView key={equipmentId} clientId={clientId} equipmentId={equipmentId} />;
}
