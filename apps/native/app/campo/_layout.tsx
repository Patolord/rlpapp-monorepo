import { useAuth } from "@clerk/expo";
import { Redirect, Tabs } from "expo-router";
import { Building2, CalendarDays, ClipboardList, Clock, MoreHorizontal, ScanLine, Sun } from "lucide-react-native";
import React from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BellButton } from "@/components/notifications/bell-button";
import { colors, type } from "@/lib/theme";
import { useFieldArea } from "@/lib/use-field-area";

/**
 * App do técnico (qr_operator), com uma barra por área (`lib/field-area.ts`):
 * Manutenção: Hoje · Agenda · Escanear · Ponto · Mais.
 * Obra: Obra · Serviços · Escanear · Ponto · Mais.
 * Pendentes não tem aba: a tela inicial avisa (`PendingBanner`) e Mais leva até lá.
 */
export default function CampoLayout() {
  const { isLoaded, isSignedIn } = useAuth();
  const insets = useSafeAreaInsets();
  const area = useFieldArea()?.area;
  // `null` tira a aba da barra; a rota continua aberta.
  const tabOf = (owner: typeof area) => (area === owner ? undefined : null);

  if (!isLoaded) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  if (!isSignedIn) return <Redirect href="/(auth)/sign-in" />;

  const header = {
    headerShown: true,
    headerShadowVisible: false,
    headerStyle: { backgroundColor: colors.bg },
    headerTitleStyle: { color: colors.text, fontSize: type.heading.fontSize, fontWeight: "600" as const },
    headerTitleAlign: "left" as const,
  };

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarLabelStyle: { fontSize: 12, lineHeight: 16, fontWeight: "600" },
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          borderTopWidth: 1,
          height: 62 + insets.bottom,
          paddingTop: 6,
          paddingBottom: insets.bottom > 0 ? insets.bottom : 6,
        },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen
        name="hoje"
        options={{ title: "Hoje", href: tabOf("manutencao"), tabBarIcon: ({ color }) => <Sun size={24} color={color} /> }}
      />
      <Tabs.Screen
        name="(obras)"
        options={{ title: "Obra", href: tabOf("obra"), tabBarIcon: ({ color }) => <Building2 size={24} color={color} /> }}
      />
      <Tabs.Screen
        name="(servicos)"
        options={{
          title: "Serviços",
          href: tabOf("obra"),
          tabBarIcon: ({ color }) => <ClipboardList size={24} color={color} />,
        }}
      />
      <Tabs.Screen
        name="os"
        options={{
          ...header,
          title: "Ordens de serviço",
          tabBarLabel: "Agenda",
          href: tabOf("manutencao"),
          headerRight: () => <BellButton tone="ghost" />,
          tabBarIcon: ({ color }) => <CalendarDays size={24} color={color} />,
        }}
      />
      <Tabs.Screen
        name="escanear"
        options={{ title: "Escanear", tabBarIcon: ({ color }) => <ScanLine size={24} color={color} />, tabBarStyle: { display: "none" } }}
      />
      <Tabs.Screen name="pendentes" options={{ ...header, title: "Pendentes", href: null }} />
      <Tabs.Screen name="ponto" options={{ ...header, title: "Ponto", tabBarIcon: ({ color }) => <Clock size={24} color={color} /> }} />
      <Tabs.Screen name="mais" options={{ title: "Mais", tabBarIcon: ({ color }) => <MoreHorizontal size={24} color={color} /> }} />
    </Tabs>
  );
}
