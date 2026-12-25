import { Stack, useLocalSearchParams } from "expo-router";

import { EquipmentTokenView } from "@/components/campo/equipment-token-view";
import { fieldStackOptions } from "@/components/navigation/field-header";
import { FieldLook } from "@/lib/look";
import { useProfile } from "@/lib/profile";

/** Etiqueta aberta fora de uma obra. O técnico vem da aba Escanear e segue no visual dele. */
export default function EquipmentTokenScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const field = useProfile()?.profile === "tecnico";
  const view = <EquipmentTokenView token={(Array.isArray(token) ? token[0] : token) ?? ""} />;

  return (
    <>
      <Stack.Screen options={{ ...(field ? fieldStackOptions : null), headerShown: true, title: "Equipamento" }} />
      {field ? <FieldLook>{view}</FieldLook> : view}
    </>
  );
}
