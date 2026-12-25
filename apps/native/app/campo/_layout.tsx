import { useAuth } from "@clerk/expo";
import { Redirect, Tabs, useRouter } from "expo-router";
import { View } from "react-native";

import type { FieldIcon } from "@/components/campo/field-ui";
import { BackButton, fieldTabHeader } from "@/components/navigation/field-header";
import { FieldTabBar } from "@/components/navigation/field-tab-bar";
import { NewOrderButton } from "@/components/ordens-servico/orders-agenda";
import { colors } from "@/lib/field-theme";
import { BuildingsIcon, CalendarBlankIcon, ClockIcon, DotsThreeIcon, HouseIcon, QrCodeIcon, WrenchIcon } from "@/lib/icons";
import { FieldLook } from "@/lib/look";
import { useFieldArea } from "@/lib/use-field-area";

const TAB_ICONS: Readonly<Record<string, FieldIcon>> = {
  hoje: HouseIcon,
  "(obras)": BuildingsIcon,
  "(servicos)": WrenchIcon,
  os: CalendarBlankIcon,
  escanear: QrCodeIcon,
  ponto: ClockIcon,
  mais: DotsThreeIcon,
};

/**
 * App do técnico (qr_operator), com uma barra por área (`lib/field-area.ts`):
 * Manutenção: Hoje · Agenda · Escanear · Ponto · Mais.
 * Obra: Obra · Serviços · Escanear · Ponto · Mais.
 * Pendentes e Minha conta não têm aba: abrem de outra tela, com o botão de voltar.
 */
export default function CampoLayout() {
  const { isLoaded, isSignedIn } = useAuth();
  const router = useRouter();
  const area = useFieldArea()?.area;
  // `null` tira a aba da barra; a rota continua aberta.
  const tabOf = (owner: typeof area) => (area === owner ? undefined : null);

  const backButton = () => <BackButton onPress={() => router.back()} />;

  if (!isLoaded) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  if (!isSignedIn) return <Redirect href="/(auth)/sign-in" />;

  return (
    <FieldLook>
      <Tabs
        // Voltar leva à tela de onde a pessoa saiu, e não à primeira aba.
        backBehavior="history"
        tabBar={(props) => <FieldTabBar {...props} icons={TAB_ICONS} />}
        screenOptions={{ headerShown: false, header: fieldTabHeader, sceneStyle: { backgroundColor: colors.bg } }}
      >
        <Tabs.Screen name="hoje" options={{ title: "Hoje", href: tabOf("manutencao") }} />
        <Tabs.Screen name="(obras)" options={{ title: "Obra", href: tabOf("obra") }} />
        <Tabs.Screen name="(servicos)" options={{ title: "Serviços", href: tabOf("obra") }} />
        <Tabs.Screen name="os" options={{ headerShown: true, title: "Agenda", headerRight: () => <NewOrderButton />, href: tabOf("manutencao") }} />
        <Tabs.Screen name="escanear" options={{ headerShown: true, title: "Escanear" }} />
        <Tabs.Screen name="pendentes" options={{ headerShown: true, title: "Pendentes", headerLeft: backButton, href: null }} />
        <Tabs.Screen name="ponto" options={{ headerShown: true, title: "Ponto" }} />
        <Tabs.Screen name="mais" options={{ headerShown: true, title: "Mais" }} />
        <Tabs.Screen name="conta" options={{ headerShown: true, title: "Minha conta", headerLeft: backButton, href: null }} />
      </Tabs>
    </FieldLook>
  );
}
