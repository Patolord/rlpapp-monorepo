import { useAuth } from "@clerk/expo";
import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";

import { VisitView } from "@/components/ordens-servico/visit-view";
import { IconButton } from "@/components/ui";
import { colors } from "@/lib/field-theme";
import { ChatCircleDotsIcon } from "@/lib/icons";
import { useServiceVisit } from "@/lib/use-service-visits";

export default function VisitScreen() {
  const router = useRouter();
  const { clientId } = useLocalSearchParams<{ clientId: string }>();
  const { userId } = useAuth();
  // A OS aberta sem sinal só tem conversa depois de o check-in chegar ao servidor.
  const orderId = useServiceVisit(userId, clientId)?.orderId;
  return (
    <>
      <Stack.Screen
        options={{
          headerRight: orderId
            ? () => (
                <IconButton
                  label="Conversa da OS"
                  icon={<ChatCircleDotsIcon size={26} color={colors.text} weight="fill" />}
                  onPress={() => router.push(`/os/${orderId}/conversa` as Href)}
                />
              )
            : undefined,
        }}
      />
      <VisitView clientId={clientId} />
    </>
  );
}
