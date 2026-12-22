import { useAuth } from "@clerk/expo";
import { formatServiceOrderNumber, SERVICE_ORDER_OUTCOME_LABELS, SERVICE_ORDER_TYPE_LABELS } from "@rlpapp/shared/manutencao/serviceOrders";
import { useRouter, type Href } from "expo-router";
import { CalendarCheck, Plus } from "lucide-react-native";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BigAction, BigRow, StatusPill } from "@/components/campo/field-ui";
import { OfflineBanner } from "@/components/campo/offline-banner";
import { EmptyState, LoadingState, SectionTitle } from "@/components/ui";
import { dayLabel, groupAgenda, hourLabel, OUTCOME_TONE } from "@/lib/service-order-agenda";
import type { OpenServiceOrder, ServiceVisit } from "@/lib/service-visits";
import { colors, space, type } from "@/lib/theme";
import { cacheTimeLabel } from "@/lib/use-cached-query";
import { useFieldAgenda } from "@/lib/use-field-orders";
import { useServiceVisits } from "@/lib/use-service-visits";

/** Agenda do técnico: o que está em atendimento, o que está marcado e o que ele concluiu há pouco. */
export function OrdersAgenda() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { userId } = useAuth();
  const { data: agenda, fromCache, cachedAt, cacheChecked } = useFieldAgenda();
  const visits = useServiceVisits(userId);
  const [now] = useState(() => Date.now());

  if (visits === undefined || (agenda === undefined && !cacheChecked)) return <LoadingState />;

  const active = visits.filter((visit) => !visit.finishedAt);
  const waiting = visits.filter((visit) => visit.finishedAt);
  const groups = groupAgenda(agenda?.open ?? [], visits, now);
  const recent = agenda?.recent ?? [];
  const nothingOpen =
    active.length + groups.started.length + groups.late.length + groups.today.length + groups.upcoming.length === 0;

  const openOrder = (order: { _id: string }) => router.push(`/os/${order._id}` as Href);
  const orderRow = (order: OpenServiceOrder) => (
    <BigRow
      key={order._id}
      title={order.customerName}
      subtitle={`${dayLabel(order.date)} · ${SERVICE_ORDER_TYPE_LABELS[order.type]}`}
      onPress={() => openOrder(order)}
    />
  );

  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxl }]}>
      <OfflineBanner
        detail={
          fromCache && cachedAt
            ? `Mostrando a agenda de ${cacheTimeLabel(cachedAt)}. Dá para atender e preencher normalmente.`
            : "Dá para atender e preencher normalmente. Envia sozinho quando o sinal voltar."
        }
      />

      {active.length > 0 ? (
        <Group title="Em atendimento">
          {active.map((visit) => (
            <BigRow
              key={visit.clientId}
              highlight
              title={visit.customerName}
              subtitle={visitSubtitle(visit)}
              onPress={() => router.push(`/os/visita/${visit.clientId}` as Href)}
            />
          ))}
        </Group>
      ) : null}

      <BigAction
        label="Abrir OS no local"
        hint="Visita que não estava marcada"
        size="md"
        variant={active.length > 0 ? "secondary" : "primary"}
        icon={<Plus size={24} color={active.length > 0 ? colors.text : colors.onPrimary} />}
        onPress={() => router.push("/os/nova" as Href)}
      />

      {groups.started.length > 0 ? <Group title="Iniciadas em outro aparelho">{groups.started.map(orderRow)}</Group> : null}
      {groups.late.length > 0 ? <Group title="Atrasadas">{groups.late.map(orderRow)}</Group> : null}
      {groups.today.length > 0 ? <Group title="Hoje">{groups.today.map(orderRow)}</Group> : null}
      {groups.upcoming.length > 0 ? <Group title="Próximas">{groups.upcoming.map(orderRow)}</Group> : null}

      {nothingOpen ? (
        <EmptyState
          icon={<CalendarCheck size={26} color={colors.primary} />}
          title={agenda ? "Nenhuma visita marcada" : "Agenda ainda não carregada"}
          description={
            agenda
              ? "As ordens de serviço que o escritório marcar para você aparecem aqui."
              : "Conecte à internet uma vez para baixar suas visitas."
          }
        />
      ) : null}

      {waiting.length > 0 ? (
        <Group title="Esperando o envio">
          {waiting.map((visit) => (
            <BigRow
              key={visit.clientId}
              title={visit.customerName}
              subtitle={visit.error ?? visitSubtitle(visit)}
              trailing={<StatusPill label={visit.error ? "Com erro" : "Na fila"} tone={visit.error ? "danger" : "warning"} />}
              onPress={() => router.push(`/os/visita/${visit.clientId}` as Href)}
            />
          ))}
        </Group>
      ) : null}

      {recent.length > 0 ? (
        <Group title="Concluídas">
          {recent.map((order) => (
            <BigRow
              key={order._id}
              title={order.customerName}
              subtitle={`${formatServiceOrderNumber(order.number)} · ${dayLabel(order.date)}`}
              trailing={
                order.outcome ? (
                  <StatusPill label={SERVICE_ORDER_OUTCOME_LABELS[order.outcome]} tone={OUTCOME_TONE[order.outcome]} />
                ) : undefined
              }
              onPress={() => openOrder(order)}
            />
          ))}
        </Group>
      ) : null}
      {fromCache && cachedAt ? <Text style={styles.stamp}>Agenda de {cacheTimeLabel(cachedAt)}</Text> : null}
    </ScrollView>
  );
}

function visitSubtitle(visit: ServiceVisit): string {
  return `${SERVICE_ORDER_TYPE_LABELS[visit.type]} · chegada ${hourLabel(visit.checkIn.at)}`;
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.group}>
      <SectionTitle title={title} style={styles.groupTitle} />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.screen, gap: space.lg },
  group: { gap: space.sm },
  groupTitle: { paddingHorizontal: 2, paddingTop: 0, paddingBottom: 0 },
  stamp: { ...type.caption, color: colors.textSecondaryOnBg, textAlign: "center" },
});
