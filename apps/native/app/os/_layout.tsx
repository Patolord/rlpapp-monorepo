import { useAuth } from "@clerk/expo";
import { Redirect, Stack } from "expo-router";

import { LoadingScreen } from "@/components/auth/loading-screen";
import { fieldStackOptions } from "@/components/navigation/field-header";
import { NewOrderButton } from "@/components/ordens-servico/orders-agenda";
import { FieldLook } from "@/lib/look";

/**
 * Ordens de serviço: agenda (para quem não tem a aba do técnico), detalhe,
 * conversa e preenchimento da visita, em tela cheia.
 */
export default function OrdersLayout() {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded) return <LoadingScreen />;
  if (!isSignedIn) return <Redirect href="/(auth)/sign-in" />;
  return (
    <FieldLook>
      <Stack screenOptions={fieldStackOptions}>
        <Stack.Screen name="index" options={{ title: "Ordens de serviço", headerRight: () => <NewOrderButton /> }} />
        <Stack.Screen name="nova" options={{ title: "Nova visita" }} />
        <Stack.Screen name="cliente/[customerId]" options={{ title: "Cliente" }} />
        <Stack.Screen name="[orderId]/index" options={{ title: "Ordem de serviço" }} />
        <Stack.Screen name="[orderId]/conversa" options={{ title: "Conversa" }} />
        <Stack.Screen name="visita/[clientId]/index" options={{ title: "Visita" }} />
        <Stack.Screen name="visita/[clientId]/equipamento/[equipmentId]" options={{ title: "Equipamento" }} />
        <Stack.Screen name="visita/[clientId]/problema/[problemId]" options={{ title: "Problema" }} />
      </Stack>
    </FieldLook>
  );
}
