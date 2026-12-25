import { useAuth } from "@clerk/expo";
import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import {
  formatServiceOrderNumber,
  SERVICE_ORDER_OUTCOME_LABELS,
  SERVICE_ORDER_STATUS_LABELS,
  SERVICE_ORDER_TYPE_LABELS,
} from "@rlpapp/shared/manutencao/serviceOrders";
import { visitTitle } from "@rlpapp/shared/manutencao/sites";
import { Stack, useRouter, type Href } from "expo-router";
import { ScrollView, Share, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OfflineBanner } from "@/components/campo/offline-banner";
import { OrderResult } from "@/components/ordens-servico/order-result";
import { AppButton, Banner, EmptyState, KeyValueList, LoadingState, StatusBadge, Surface } from "@/components/ui";
import { mapsSearchUrl, openUrl } from "@/lib/links";
import { dateTimeLabel, dayLabel, durationLabel, isSameVisit, ORDER_STATUS_TONE } from "@/lib/service-order-agenda";
import { orderReportText } from "@/lib/service-order-report";
import { colors, fieldContent, space, type } from "@/lib/field-theme";
import { BuildingsIcon, ChatCircleDotsIcon, FileTextIcon, MapPinIcon, NavigationArrowIcon, PaperPlaneRightIcon } from "@/lib/icons";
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
        icon={<FileTextIcon size={26} color={colors.primary} weight="fill" />}
        title={detail === null ? "Esta ordem de serviço não está mais disponível" : "Sem conexão para abrir esta OS"}
        description={detail === null ? "Ela pode ter sido passada para outra pessoa." : "Conecte à internet e tente de novo."}
        style={styles.empty}
      />
    );
  }

  const visit = open ? visits?.find((item) => isSameVisit(open, item)) : undefined;
  const { address, customerId, checkIn, checkOut } = order;
  // A volta ao cliente começa por aqui: a tela dele mostra a pendência e abre a visita.
  const returnVisit = order.status === "completed" && order.pendingOpen && customerId !== null;

  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxl }]}>
      <Stack.Screen options={{ title: formatServiceOrderNumber(order.number) }} />
      <OfflineBanner />
      <Surface style={styles.head}>
        <Text style={[type.heading, { color: colors.text }]}>{visitTitle(order)}</Text>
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

      {order.siteNotes && order.status !== "completed" ? (
        <Banner tone="info" title="Orientações do local" detail={order.siteNotes} />
      ) : null}

      <KeyValueList
        items={[
          { label: "Data", value: checkIn ? null : dayLabel(order.date) },
          { label: "Endereço", value: address },
          { label: "O que fazer", value: order.description },
          { label: "Técnico", value: order.technicianName },
          { label: "Check-in", value: checkIn ? dateTimeLabel(checkIn.at) : null },
          { label: "Check-out", value: checkOut ? dateTimeLabel(checkOut.at) : null },
          { label: "Tempo no cliente", value: checkIn && checkOut ? durationLabel(checkOut.at - checkIn.at) : null },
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
          icon={<MapPinIcon size={22} color={colors.onPrimary} weight="fill" />}
          onPress={() => void startOrder(open)}
        />
      ) : null}
      {address && order.status !== "completed" ? (
        <AppButton
          label="Como chegar"
          variant="secondary"
          block
          icon={<NavigationArrowIcon size={22} color={colors.primary} weight="fill" />}
          onPress={() => openUrl(mapsSearchUrl(address))}
        />
      ) : null}
      {detail?.status === "completed" ? (
        <AppButton
          label="Enviar o relatório"
          block
          icon={<PaperPlaneRightIcon size={22} color={colors.onPrimary} weight="fill" />}
          onPress={() => void Share.share({ message: orderReportText(detail) })}
        />
      ) : null}
      {customerId ? (
        <AppButton
          label={returnVisit ? "Voltar ao cliente" : "Histórico do cliente"}
          variant="secondary"
          block
          icon={<BuildingsIcon size={22} color={colors.primary} weight="fill" />}
          onPress={() => router.push(`/os/cliente/${customerId}` as Href)}
        />
      ) : null}
      <AppButton
        label="Conversa da OS"
        variant="secondary"
        block
        icon={<ChatCircleDotsIcon size={22} color={colors.primary} weight="fill" />}
        onPress={() => router.push(`/os/${orderId}/conversa` as Href)}
      />

      {detail?.status === "completed" ? <OrderResult order={detail} /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { ...fieldContent, gap: space.lg },
  empty: { margin: space.screen },
  head: { gap: space.xs },
  meta: { ...type.bodySm, color: colors.textSecondary },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, paddingTop: space.xs },
});
