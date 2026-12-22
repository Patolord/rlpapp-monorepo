import { Tabs } from "expo-router";

import { AreaTabs } from "@/components/navigation/area-tabs";
import { useProfile } from "@/lib/profile";
import { opensScreen } from "@/lib/screen-access";

// RH: Funcionários · Folha · Ponto (B3).
export default function RhLayout() {
  const me = useProfile();
  return (
    <AreaTabs title="RH" subtitle="Equipe, folha e ponto">
      <Tabs.Screen name="index" options={{ title: "Funcionários" }} />
      <Tabs.Screen name="folha" options={{ title: "Folha", href: opensScreen(me?.user, "rh.folha") ? undefined : null }} />
      <Tabs.Screen name="ponto" options={{ title: "Ponto", href: opensScreen(me?.user, "rh.ponto") ? undefined : null }} />
    </AreaTabs>
  );
}
