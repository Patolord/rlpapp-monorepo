import { useAuth } from "@clerk/expo";
import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import {
  formatServiceOrderNumber,
  SERVICE_ORDER_OUTCOME_LABELS,
  SERVICE_ORDER_STATUS_LABELS,
  SERVICE_ORDER_TYPE_LABELS,
} from "@rlpapp/shared/manutencao/serviceOrders";
import { useRouter, type Href } from "expo-router";
import { FileQuestion, MapPin, MessageCircle, Navigation } from "lucide-react-native";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OfflineBanner } from "@/components/campo/offline-banner";
import { OrderResult } from "@/components/ordens-servico/order-result";
import { AppButton, Banner, EmptyState, KeyValueList, LoadingState, StatusBadge, Surface } from "@/components/ui";
import { openUrl } from "@/lib/links";
import { dateTimeLabel, dayLabel, isSameVisit, ORDER_STATUS_TONE } from "@/lib/service-order-agenda";
import { colors, space, type } from "@/lib/theme";
import { useCachedQuery } from "@/lib/use-cached-query";
import { useFieldAgenda, useStartVisit } from "@/lib/use-field-orders";
import { useServiceVisits } from "@/lib/use-service-visits";

/** Uma OS: antes da visita, o que fazer e o check-in; depois, o que foi registrado. */
export function OrderView({ orderId }: { orderId: Id<"serviceOrders"> }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { userId } = useAuth();
  const { data: agenda } = useFieldAgenda();
  const visits = useServiceVisits(userId);
  const { data: detail, cacheChecked } = useCachedQuery(userId ? `os:${userId}:${orderId}` : null, api.serviceOrders.get, {
    orderId,
  });
  const { starting, startOrder } = useStartVisit();

  // A agenda guarda tudo o que a visita precisa, então serve de reserva sem sinal.
  const open = agenda?.open.find((item) => item._id === orderId);
  const order = detail ?? open;
  if (!order) {
    if (detail === undefined && !cacheChecked) return <LoadingState />;
    return (
      <EmptyState
        icon={<FileQuestion size={26} color={colors.primary} />}
        title={detail === null ? "Esta ordem de serviço não está mais disponível" : "Sem conexão para abrir esta OS"}
        description={detail === null ? "Ela pode ter sido passada para outra pessoa." : "Conecte à internet e tente de novo."}
        style={styles.empty}
      />
    );
  }

  const visit = open ? visits?.find((item) => isSameVisit(open, item)) : undefined;
  const address = order.address;

  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxl }]}>
      <OfflineBanner />
      <Surface style={styles.head}>
        <Text style={[type.heading, { color: colors.text }]}>{order.customerName}</Text>
        <Text style={styles.meta}>
          {formatServiceOrderNumber(order.number)} · {SERVICE_ORDER_TYPE_LABELS[order.type]}
        </Text>
        <View style={styles.badges}>
          <StatusBadge label={SERVICE_ORDER_STATUS_LABELS[order.status]} tone={ORDER_STATUS_TONE[order.status]} />
          {order.outcome && order.outcome !== "done" ? (
            <StatusBadge label={SERVICE_ORDER_OUTCOME_LABELS[order.outcome]} tone={order.pendingOpen ? "warning" : "success"} />
          ) : null}
        </View>
      </Surface>

      {order.pendingNote ? (
        <Banner
          tone={order.pendingOpen ? "warning" : "success"}
          title={order.pendingOpen ? "Pendência aberta" : "Pendência resolvida"}
          detail={order.pendingNote}
        />
      ) : null}
      {detail?.status === "canceled" ? (
        <Banner tone="neutral" title="OS cancelada" detail={detail.cancelReason ?? undefined} />
      ) : null}

      <KeyValueList
        items={[
          { label: "Data", value: order.checkIn ? null : dayLabel(order.date) },
          { label: "Endereço", value: address },
          { label: "O que fazer", value: order.description },
          { label: "Técnico", value: order.technicianName },
          { label: "Check-in", value: order.checkIn ? dateTimeLabel(order.checkIn.at) : null },
          { label: "Check-out", value: order.checkOut ? dateTimeLabel(order.checkOut.at) : null },
        ]}
      />

      {visit ? (
        <AppButton
          label={visit.finishedAt ? "Ver o envio" : "Continuar o preenchimento"}
          block
          onPress={() => router.replace(`/os/visita/${visit.clientId}` as Href)}
        />
      ) : open ? (
        <AppButton
          label={open.clientId ? "Continuar neste aparelho" : "Fazer check-in"}
          loadingLabel={open.clientId ? "Abrindo…" : "Marcando a localização…"}
          loading={starting}
          block
          icon={<MapPin size={18} color={colors.onPrimary} />}
          onPress={() => void startOrder(open)}
        />
      ) : null}
      {address && order.status !== "completed" ? (
        <AppButton
          label="Como chegar"
          variant="secondary"
          block
          icon={<Navigation size={18} color={colors.text} />}
          onPress={() => openUrl(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`)}
        />
      ) : null}
      <AppButton
        label="Conversa da OS"
        variant="secondary"
        block
        icon={<MessageCircle size={18} color={colors.text} />}
        onPress={() => router.push(`/os/${orderId}/conversa` as Href)}
      />

      {detail?.status === "completed" ? <OrderResult order={detail} /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.screen, gap: space.lg },
  empty: { margin: space.screen },
  head: { gap: space.xs },
  meta: { ...type.bodySm, color: colors.textSecondary },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, paddingTop: space.xs },
});
