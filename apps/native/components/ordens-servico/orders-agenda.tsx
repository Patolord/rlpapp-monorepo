import { useAuth } from "@clerk/expo";
import { SERVICE_ORDER_OUTCOME_LABELS } from "@rlpapp/shared/manutencao/serviceOrders";
import { visitTitle } from "@rlpapp/shared/manutencao/sites";
import { useRouter, type Href } from "expo-router";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BigRow, GroupTitle, StatusPill, type RowState } from "@/components/campo/field-ui";
import { OfflineBanner } from "@/components/campo/offline-banner";
import { EmptyState, IconButton, LoadingState } from "@/components/ui";
import { colors, fieldContent, space, type, type Tone } from "@/lib/field-theme";
import { CalendarCheckIcon, PlusIcon } from "@/lib/icons";
import { durationLabel, groupByDay, groupAgenda, hourLabel, inRoute, lastSpot, OUTCOME_TONE, whenLabel } from "@/lib/service-order-agenda";
import type { OpenServiceOrder } from "@/lib/service-visits";
import { cacheTimeLabel } from "@/lib/use-cached-query";
import { useFieldAgenda } from "@/lib/use-field-orders";
import { useNow } from "@/lib/use-now";
import { useServiceVisits } from "@/lib/use-service-visits";

/** Botão do topo da agenda: visita que não estava marcada. */
export function NewOrderButton() {
  const router = useRouter();
  return (
    <IconButton
      label="Nova visita"
      icon={<PlusIcon size={26} color={colors.text} weight="bold" />}
      onPress={() => router.push("/os/nova" as Href)}
    />
  );
}

/** Agenda do técnico: o que está em atendimento, o que está marcado e o que ele concluiu há pouco. */
export function OrdersAgenda() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { userId } = useAuth();
  const { data: agenda, fromCache, cachedAt, cacheChecked } = useFieldAgenda();
  const visits = useServiceVisits(userId);
  const now = useNow();

  if (visits === undefined || (agenda === undefined && !cacheChecked)) return <LoadingState />;

  const active = visits.filter((visit) => !visit.finishedAt);
  const waiting = visits.filter((visit) => visit.finishedAt);
  const recent = agenda?.recent ?? [];
  const spot = lastSpot([...recent, ...visits].map((visit) => visit.checkIn), now);
  const groups = groupAgenda(agenda?.open ?? [], visits, now, spot);
  // Fica à parte até o escritório resolver: é o que ainda pede uma volta ao cliente.
  const pendingOrders = recent.filter((order) => order.pendingOpen);
  const finished = recent.filter((order) => !order.pendingOpen);
  const nothingOpen =
    active.length + groups.started.length + groups.late.length + groups.today.length + groups.upcoming.length === 0;

  const openOrder = (order: { _id: string }) => router.push(`/os/${order._id}` as Href);
  const openVisit = (visit: { clientId: string }) => router.push(`/os/visita/${visit.clientId}` as Href);
  const orderRow = (order: OpenServiceOrder, when: string, state: RowState = "plain") => (
    <BigRow key={order._id} state={state} when={when} title={visitTitle(order)} onPress={() => openOrder(order)} />
  );

  // Na ordem da rota; a hora só aparece quando foi combinada com o cliente.
  const dayRow = (order: OpenServiceOrder) =>
    orderRow(order, order.fixedTime === false ? "" : hourLabel(order.date));

  return (
    <ScrollView
      contentContainerStyle={[fieldContent, { paddingBottom: insets.bottom + space.xxl }]}
      showsVerticalScrollIndicator={false}
    >
      <OfflineBanner
        detail={
          fromCache && cachedAt
            ? `Mostrando a agenda de ${cacheTimeLabel(cachedAt)}. Dá para atender e preencher normalmente.`
            : "Dá para atender e preencher normalmente. Envia sozinho quando o sinal voltar."
        }
      />

      {active.length > 0 ? (
        <Group title="Em atendimento" tone="info">
          {active.map((visit) => (
            <BigRow
              key={visit.clientId}
              state="active"
              when={hourLabel(visit.checkIn.at)}
              title={visitTitle(visit)}
              subtitle={durationLabel(now - visit.checkIn.at)}
              onPress={() => openVisit(visit)}
            />
          ))}
        </Group>
      ) : null}

      {groups.started.length > 0 ? (
        <Group title="Iniciadas em outro aparelho" tone="info">
          {groups.started.map((order) => orderRow(order, whenLabel(order.date, now)))}
        </Group>
      ) : null}
      {groups.late.length > 0 ? (
        <Group title="Atrasadas" tone="danger">
          {groups.late.map((order) => orderRow(order, whenLabel(order.date, now), "late"))}
        </Group>
      ) : null}
      {groups.today.length > 0 ? (
        <Group title="Hoje">{groups.today.map(dayRow)}</Group>
      ) : null}
      {groupByDay(groups.upcoming, now).map(({ label, orders }) => (
        <Group key={label} title={label}>
          {inRoute(orders).map(dayRow)}
        </Group>
      ))}

      {nothingOpen ? (
        <EmptyState
          icon={<CalendarCheckIcon size={26} color={colors.primary} weight="fill" />}
          title={agenda ? "Nenhuma visita marcada" : "Agenda ainda não carregada"}
          description={
            agenda
              ? "As ordens de serviço que o escritório marcar para você aparecem aqui."
              : "Conecte à internet uma vez para baixar suas visitas."
          }
        />
      ) : null}

      {waiting.length > 0 ? (
        <Group title="Esperando o envio" tone="warning">
          {waiting.map((visit) => (
            <BigRow
              key={visit.clientId}
              when={whenLabel(visit.checkIn.at, now)}
              title={visitTitle(visit)}
              subtitle={visit.error}
              trailing={<StatusPill label={visit.error ? "Com erro" : "Na fila"} tone={visit.error ? "danger" : "warning"} />}
              onPress={() => openVisit(visit)}
            />
          ))}
        </Group>
      ) : null}

      {pendingOrders.length > 0 ? (
        <Group title="Com pendência" tone="warning">
          {pendingOrders.map((order) => (
            <BigRow
              key={order._id}
              when={whenLabel(order.date, now)}
              title={visitTitle(order)}
              subtitle={order.pendingNote}
              subtitleTone="warning"
              onPress={() => openOrder(order)}
            />
          ))}
        </Group>
      ) : null}
      {finished.length > 0 ? (
        <Group title="Concluídas" tone="success">
          {finished.map((order) => {
            const pending = order.outcome !== null && order.outcome !== "done" ? order.outcome : null;
            return (
              <BigRow
                key={order._id}
                state={pending ? "plain" : "done"}
                when={whenLabel(order.date, now)}
                title={visitTitle(order)}
                subtitle={order.checkIn && order.checkOut ? durationLabel(order.checkOut.at - order.checkIn.at) : null}
                trailing={
                  pending ? (
                    <StatusPill label={SERVICE_ORDER_OUTCOME_LABELS[pending]} tone={OUTCOME_TONE[pending]} />
                  ) : undefined
                }
                onPress={() => openOrder(order)}
              />
            );
          })}
        </Group>
      ) : null}
      {fromCache && cachedAt ? <Text style={styles.stamp}>Agenda de {cacheTimeLabel(cachedAt)}</Text> : null}
    </ScrollView>
  );
}

function Group({ title, tone, children }: { title: string; tone?: Tone; children: React.ReactNode }) {
  return (
    <View style={styles.group}>
      <GroupTitle title={title} tone={tone} />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.sm },
  stamp: { ...type.caption, color: colors.textSecondaryOnBg, textAlign: "center" },
});
