import { useAuth } from "@clerk/expo";
import { Redirect, Stack } from "expo-router";

import { LoadingScreen } from "@/components/auth/loading-screen";
import { useNativeHeaderOptions } from "@/lib/native-header";

/**
 * Ordens de serviço: agenda (para quem não tem a aba do técnico), detalhe,
 * conversa e preenchimento da visita, em tela cheia.
 */
export default function OrdersLayout() {
  const { isLoaded, isSignedIn } = useAuth();
  const header = useNativeHeaderOptions();
  if (!isLoaded) return <LoadingScreen />;
  if (!isSignedIn) return <Redirect href="/(auth)/sign-in" />;
  return (
    <Stack screenOptions={header}>
      <Stack.Screen name="index" options={{ title: "Ordens de serviço" }} />
      <Stack.Screen name="nova" options={{ title: "Abrir OS no local" }} />
      <Stack.Screen name="[orderId]/index" options={{ title: "Ordem de serviço" }} />
      <Stack.Screen name="[orderId]/conversa" options={{ title: "Conversa da OS" }} />
      <Stack.Screen name="visita/[clientId]/index" options={{ title: "Visita" }} />
      <Stack.Screen name="visita/[clientId]/equipamento/[equipmentId]" options={{ title: "Equipamento" }} />
    </Stack>
  );
}
