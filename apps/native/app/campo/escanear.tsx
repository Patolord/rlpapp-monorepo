import { useAuth } from "@clerk/expo";
import { useIsFocused, useRouter } from "expo-router";
import { View } from "react-native";

import { FieldScanner } from "@/components/campo/field-scanner";
import { obraTitle } from "@/components/campo/obra";
import { useMyObras } from "@/components/campo/use-my-obras";
import { colors } from "@/lib/field-theme";
import { checkedEquipment } from "@/lib/service-visit-form";
import { useFieldArea } from "@/lib/use-field-area";
import { useServiceVisits } from "@/lib/use-service-visits";

/** Aba Escanear do técnico. A câmera só fica ligada com a aba aberta. */
export default function CampoEscanearScreen() {
  const focused = useIsFocused();
  const area = useFieldArea()?.area;
  if (!focused || !area) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  return area === "obra" ? <ObraScanner /> : <VisitScanner />;
}

function useOpenToken() {
  const router = useRouter();
  return (token: string) => router.push({ pathname: "/equipamento/[token]", params: { token } });
}

/** Na Manutenção, lembra o atendimento em andamento. */
function VisitScanner() {
  const { userId } = useAuth();
  const visit = useServiceVisits(userId)?.find((item) => !item.finishedAt);
  const checked = visit ? (checkedEquipment(visit) ?? { done: 0, total: 0 }) : null;
  return <FieldScanner onToken={useOpenToken()} context={visit && checked ? { title: visit.customerName, ...checked } : null} />;
}

/** Na Obra, a obra em que a pessoa está e quantos equipamentos já foram registrados. */
function ObraScanner() {
  const { current } = useMyObras();
  return (
    <FieldScanner
      onToken={useOpenToken()}
      context={current ? { title: obraTitle(current), done: current.registeredCount, total: current.qrCount } : null}
    />
  );
}
