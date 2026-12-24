import { useAuth } from "@clerk/expo";
import { SERVICE_ORDER_TYPE_LABELS } from "@rlpapp/shared/manutencao/serviceOrders";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { BigAction, BigRow, DeepCard, DeepProgress, StatusPill } from "@/components/campo/field-ui";
import { OfflineBanner } from "@/components/campo/offline-banner";
import { PendingBanner } from "@/components/campo/pending-banner";
import { FieldHeader } from "@/components/navigation/field-header";
import { BellButton } from "@/components/notifications/bell-button";
import { EmptyState, LoadingState } from "@/components/ui";
import { colors, fieldContent, fonts, radius, space, type } from "@/lib/field-theme";
import { plural } from "@/lib/format";
import { CalendarCheckIcon, CaretRightIcon, NavigationArrowIcon, PlusIcon, WarningIcon } from "@/lib/icons";
import { mapsSearchUrl, openUrl } from "@/lib/links";
import { dayLabel, hourLabel, planDay, whenLabel } from "@/lib/service-order-agenda";
import { checkedEquipment } from "@/lib/service-visit-form";
import type { OpenServiceOrder, ServiceVisit } from "@/lib/service-visits";
import { cacheTimeLabel } from "@/lib/use-cached-query";
import { useFieldAgenda, useStartVisit } from "@/lib/use-field-orders";
import { useServiceVisits } from "@/lib/use-service-visits";

/** Tela inicial da área de Manutenção: para onde ir agora e o resto do dia. */
export function TodayView() {
  const router = useRouter();
  const { userId } = useAuth();
  const { data: agenda, fromCache, cachedAt, cacheChecked } = useFieldAgenda();
  const visits = useServiceVisits(userId);
  const { starting, startOrder } = useStartVisit("push");
  const now = useCurrentDay();

  const loading = visits === undefined || (agenda === undefined && !cacheChecked);
  const day = loading ? null : planDay(agenda ?? { open: [], recent: [] }, visits, now);
  const openVisit = (clientId: string) => router.push(`/os/visita/${clientId}` as Href);
  const openOrder = (orderId: string) => router.push(`/os/${orderId}` as Href);

  return (
    <View style={styles.screen}>
      <FieldHeader title={day ? headline(day, now) : "Suas visitas"} right={<BellButton />} />
      <ScrollView contentContainerStyle={fieldContent} showsVerticalScrollIndicator={false}>
        {day?.active.map((visit) => (
          <ActiveVisit key={visit.clientId} visit={visit} onContinue={() => openVisit(visit.clientId)} />
        ))}
        {day && day.active.length > 0 ? null : day?.next ? (
          <NextCustomer
            order={day.next}
            now={now}
            starting={starting}
            onOpen={() => openOrder(day.next!._id)}
            onCheckIn={() => void startOrder(day.next!)}
          />
        ) : loading ? (
          <LoadingState />
        ) : (
          <EmptyState
            icon={<CalendarCheckIcon size={26} color={colors.primary} weight="fill" />}
            title={agenda ? "Nenhuma visita marcada" : "Agenda ainda não carregada"}
            description={
              agenda
                ? "As ordens de serviço que o escritório marcar para você aparecem aqui."
                : "Conecte à internet uma vez para baixar suas visitas."
            }
          />
        )}

        <OfflineBanner
          detail={
            fromCache && cachedAt
              ? `Mostrando a agenda de ${cacheTimeLabel(cachedAt)}. Dá para atender normalmente.`
              : "Dá para atender normalmente. Envia sozinho quando o sinal voltar."
          }
        />
        <PendingBanner onPress={() => router.push("/campo/pendentes" as Href)} />

        {day?.done.map((order) => {
          const pending = order.outcome !== null && order.outcome !== "done";
          return (
            <BigRow
              key={order._id}
              state={pending ? "plain" : "done"}
              when={hourLabel(order.date)}
              title={order.customerName}
              trailing={pending ? <StatusPill label="Com pendência" tone="warning" /> : undefined}
              onPress={() => openOrder(order._id)}
            />
          );
        })}
        {day?.waiting.map((visit) => (
          <BigRow
            key={visit.clientId}
            when={hourLabel(visit.checkIn.at)}
            title={visit.customerName}
            subtitle={visit.error}
            trailing={<StatusPill label={visit.error ? "Com erro" : "Na fila"} tone={visit.error ? "danger" : "warning"} />}
            onPress={() => openVisit(visit.clientId)}
          />
        ))}
        {day?.rest.map((order) => (
          <BigRow
            key={order._id}
            when={whenLabel(order.date, now)}
            title={order.customerName}
            onPress={() => openOrder(order._id)}
          />
        ))}

        <View style={styles.pair}>
          {day && day.late.length > 0 ? (
            <BigAction
              size="md"
              variant="danger"
              icon={WarningIcon}
              label={plural(day.late.length, "atrasada")}
              onPress={() => router.navigate("/campo/os" as Href)}
              style={styles.grow}
            />
          ) : null}
          <BigAction
            size="md"
            variant="soft"
            icon={PlusIcon}
            label="Abrir OS"
            onPress={() => router.push("/os/nova" as Href)}
            style={styles.grow}
          />
        </View>
      </ScrollView>
    </View>
  );
}

function ActiveVisit({ visit, onContinue }: { visit: ServiceVisit; onContinue: () => void }) {
  const checked = checkedEquipment(visit);
  return (
    <DeepCard style={styles.active}>
      <Text style={styles.activeHour} accessibilityLabel={`Check-in às ${hourLabel(visit.checkIn.at)}`}>
        {hourLabel(visit.checkIn.at)}
      </Text>
      <View style={styles.texts}>
        <Text style={styles.client}>{visit.customerName}</Text>
        {checked ? null : <Text style={styles.detail}>{SERVICE_ORDER_TYPE_LABELS[visit.type]}</Text>}
      </View>
      {checked ? (
        <View style={styles.progress}>
          <DeepProgress done={checked.done} total={checked.total} height={16} />
          <Text style={styles.count}>
            {checked.done} de {checked.total} conferidos
          </Text>
        </View>
      ) : null}
      <BigAction label="Continuar" variant="onDeep" onPress={onContinue} />
    </DeepCard>
  );
}

function NextCustomer({
  order,
  now,
  starting,
  onOpen,
  onCheckIn,
}: {
  order: OpenServiceOrder;
  now: number;
  starting: boolean;
  onOpen: () => void;
  onCheckIn: () => void;
}) {
  const { address } = order;
  const today = dayLabel(order.date) === dayLabel(now);
  const equipment = order.pmoc?.equipment.length ?? 0;
  return (
    <DeepCard>
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityHint="Abre a ordem de serviço"
        style={({ pressed }) => [styles.next, pressed && { opacity: 0.85 }]}
      >
        <View style={styles.nextTop}>
          <Text style={styles.nextHour}>{whenLabel(order.date, now)}</Text>
          <View style={styles.tag}>
            <Text style={styles.tagText}>{SERVICE_ORDER_TYPE_LABELS[order.type]}</Text>
          </View>
        </View>
        <View style={styles.clientRow}>
          <View style={styles.texts}>
            <Text style={styles.client}>{order.customerName}</Text>
            {today ? null : (
              <Text style={styles.detail}>
                {dayLabel(order.date)}, {hourLabel(order.date)}
              </Text>
            )}
            {address ? <Text style={styles.detail}>{address}</Text> : null}
            {equipment > 0 ? <Text style={styles.detail}>{plural(equipment, "equipamento")}</Text> : null}
            {order.description ? (
              <Text style={styles.detail} numberOfLines={2}>
                {order.description}
              </Text>
            ) : null}
          </View>
          <CaretRightIcon size={24} color={colors.onDeepSoft} weight="bold" />
        </View>
      </Pressable>
      <View style={styles.pair}>
        {address ? (
          <BigAction
            variant="onDeepSoft"
            icon={NavigationArrowIcon}
            label="Rota"
            size="md"
            onPress={() => openUrl(mapsSearchUrl(address))}
            style={styles.route}
          />
        ) : null}
        <BigAction
          variant="onDeep"
          size="md"
          label={starting ? "Abrindo…" : order.clientId ? "Continuar" : "Fazer check-in"}
          disabled={starting}
          onPress={onCheckIn}
          style={[styles.grow, styles.checkIn]}
        />
      </View>
    </DeepCard>
  );
}

/** Hora atual, refeita ao voltar para a tela ou para o app: a aba fica montada de um dia para o outro. */
function useCurrentDay(): number {
  const [now, setNow] = useState(() => Date.now());
  useFocusEffect(
    useCallback(() => {
      setNow(Date.now());
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") setNow(Date.now());
      });
      return () => subscription.remove();
    }, [])
  );
  return now;
}

/** "4 visitas hoje". A próxima só conta se for de hoje. */
function headline(day: ReturnType<typeof planDay>, now: number): string {
  if (day.active.length > 0) return "Em atendimento";
  const nextToday = day.next && dayLabel(day.next.date) === dayLabel(now) ? 1 : 0;
  const total = day.done.length + day.waiting.length + day.rest.length + nextToday;
  return total === 0 ? "Nenhuma visita hoje" : `${plural(total, "visita")} hoje`;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  pair: { flexDirection: "row", gap: space.md },
  grow: { flex: 1, minWidth: 0 },
  next: { gap: space.md },
  nextTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  nextHour: { fontSize: 48, lineHeight: 56, fontFamily: fonts.heavy, letterSpacing: -1, color: colors.onDeep },
  tag: { flexShrink: 1, borderRadius: radius.pill, paddingHorizontal: 16, paddingVertical: 9, backgroundColor: colors.deepRaised },
  tagText: { fontSize: 17, lineHeight: 21, fontFamily: fonts.heavy, color: colors.onDeep },
  clientRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  texts: { flex: 1, gap: 2 },
  client: { fontSize: 27, lineHeight: 33, fontFamily: fonts.heavy, letterSpacing: -0.3, color: colors.onDeep },
  detail: { ...type.bodySm, fontSize: 17, lineHeight: 23, color: colors.onDeepSoft },
  route: { minHeight: 72, minWidth: 112 },
  checkIn: { minHeight: 72 },
  active: { gap: space.lg, paddingTop: space.xxl },
  activeHour: { fontSize: 64, lineHeight: 72, fontFamily: fonts.heavy, letterSpacing: -1.5, color: colors.onDeep },
  progress: { gap: 10 },
  count: { fontSize: 19, lineHeight: 24, fontFamily: fonts.heavy, color: colors.onDeep },
});
