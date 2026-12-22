import { useAuth } from "@clerk/expo";
import { SERVICE_ORDER_TYPE_LABELS } from "@rlpapp/shared/manutencao/serviceOrders";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { CalendarCheck, MapPin, Navigation, Plus } from "lucide-react-native";
import { useCallback, useState } from "react";
import { AppState, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BigAction, BigRow, StatusPill } from "@/components/campo/field-ui";
import { OfflineBanner } from "@/components/campo/offline-banner";
import { PendingBanner } from "@/components/campo/pending-banner";
import { PontoButton } from "@/components/campo/ponto-button";
import { BellButton } from "@/components/notifications/bell-button";
import { AppButton, EmptyState, LoadingState, Pill, SectionTitle } from "@/components/ui";
import { plural } from "@/lib/format";
import { mapsSearchUrl, openUrl } from "@/lib/links";
import { dayLabel, hourLabel, OUTCOME_TONE, planDay } from "@/lib/service-order-agenda";
import type { OpenServiceOrder } from "@/lib/service-visits";
import { colors, radius, shadow, space, type } from "@/lib/theme";
import { cacheTimeLabel } from "@/lib/use-cached-query";
import { useFieldAgenda, useStartVisit } from "@/lib/use-field-orders";
import { useServiceVisits } from "@/lib/use-service-visits";

/** Tela inicial da área de Manutenção: o próximo cliente e a rotina do dia. */
export function TodayView() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { userId } = useAuth();
  const { data: agenda, fromCache, cachedAt, cacheChecked } = useFieldAgenda();
  const visits = useServiceVisits(userId);
  const { starting, startOrder } = useStartVisit("push");
  const { now, focused } = useCurrentDay();

  const loading = visits === undefined || (agenda === undefined && !cacheChecked);
  const day = loading ? null : planDay(agenda ?? { open: [], recent: [] }, visits, now);
  const openVisit = (clientId: string) => router.push(`/os/visita/${clientId}` as Href);
  const openOrder = (orderId: string) => router.push(`/os/${orderId}` as Href);

  return (
    <View style={styles.screen}>
      {focused ? <StatusBar style="light" /> : null}
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={[styles.header, { paddingTop: insets.top + space.md }]}>
          <View style={styles.headerTop}>
            <Text style={[type.bodySm, { color: colors.onPrimaryDeep }]}>{longDay(now)}</Text>
            <BellButton tone="ghost" color={colors.onPrimary} />
          </View>
          <Text style={[type.display, { color: colors.onPrimary }]} accessibilityRole="header">
            {day ? headline(day, now) : "Suas visitas"}
          </Text>
        </View>

        <View style={styles.content}>
          {day?.active.map((visit) => (
            <View key={visit.clientId} style={styles.nextCard}>
              <Text style={styles.nextWhen}>Em atendimento desde {hourLabel(visit.checkIn.at)}</Text>
              <Text style={[type.title, { color: colors.text }]}>{visit.customerName}</Text>
              <Text style={styles.detail}>{SERVICE_ORDER_TYPE_LABELS[visit.type]}</Text>
              <AppButton label="Continuar o atendimento" block onPress={() => openVisit(visit.clientId)} />
            </View>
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
            <View style={styles.nextCard}>
              <LoadingState />
            </View>
          ) : (
            <EmptyState
              icon={<CalendarCheck size={26} color={colors.primary} />}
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
          <PontoButton onPress={() => router.navigate("/campo/ponto" as Href)} />

          {day && day.rest.length + day.done.length + day.waiting.length > 0 ? (
            <View style={styles.group}>
              <SectionTitle title="Rotina do dia" style={styles.section} />
              {day.done.map((order) => (
                <BigRow
                  key={order._id}
                  title={order.customerName}
                  subtitle={`${hourLabel(order.date)} · ${SERVICE_ORDER_TYPE_LABELS[order.type]}`}
                  trailing={
                    <StatusPill
                      label={order.outcome && order.outcome !== "done" ? "Com pendência" : "Feita"}
                      tone={order.outcome ? OUTCOME_TONE[order.outcome] : "success"}
                    />
                  }
                  onPress={() => openOrder(order._id)}
                />
              ))}
              {day.waiting.map((visit) => (
                <BigRow
                  key={visit.clientId}
                  title={visit.customerName}
                  subtitle={visit.error ?? `${hourLabel(visit.checkIn.at)} · ${SERVICE_ORDER_TYPE_LABELS[visit.type]}`}
                  trailing={<StatusPill label={visit.error ? "Com erro" : "Na fila"} tone={visit.error ? "danger" : "warning"} />}
                  onPress={() => openVisit(visit.clientId)}
                />
              ))}
              {day.rest.map((order) => (
                <BigRow
                  key={order._id}
                  title={order.customerName}
                  subtitle={`${hourLabel(order.date)} · ${SERVICE_ORDER_TYPE_LABELS[order.type]}`}
                  trailing={<StatusPill label="A fazer" tone="neutral" />}
                  onPress={() => openOrder(order._id)}
                />
              ))}
            </View>
          ) : null}

          {day && day.late.length > 0 ? (
            <View style={styles.group}>
              <SectionTitle title="Atrasadas" style={styles.section} />
              {day.late.map((order) => (
                <BigRow
                  key={order._id}
                  title={order.customerName}
                  subtitle={`${dayLabel(order.date)} · ${SERVICE_ORDER_TYPE_LABELS[order.type]}`}
                  onPress={() => openOrder(order._id)}
                />
              ))}
            </View>
          ) : null}

          <BigAction
            label="Abrir OS no local"
            hint="Visita que não estava marcada"
            size="md"
            variant="secondary"
            icon={<Plus size={24} color={colors.text} />}
            onPress={() => router.push("/os/nova" as Href)}
          />
        </View>
      </ScrollView>
    </View>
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
    <View style={styles.nextCard}>
      <View style={styles.nextTop}>
        <Text style={styles.nextWhen}>
          Próximo cliente, {today ? hourLabel(order.date) : `${dayLabel(order.date)} ${hourLabel(order.date)}`}
        </Text>
        <Pill label={SERVICE_ORDER_TYPE_LABELS[order.type]} tone="info" />
      </View>
      <View style={styles.nextText}>
        <Text style={[type.title, { color: colors.text }]}>{order.customerName}</Text>
        {address ? <Text style={styles.detail}>{address}</Text> : null}
        {order.description ? (
          <Text style={styles.detail} numberOfLines={3}>
            {order.description}
          </Text>
        ) : null}
        {equipment > 0 ? <Text style={styles.detail}>{plural(equipment, "equipamento")} para conferir</Text> : null}
      </View>
      <View style={styles.nextActions}>
        {address ? (
          <AppButton
            label="Rota"
            variant="secondary"
            icon={<Navigation size={18} color={colors.text} />}
            onPress={() => openUrl(mapsSearchUrl(address))}
            style={styles.action}
          />
        ) : null}
        <AppButton
          label={order.clientId ? "Continuar" : "Fazer check-in"}
          loading={starting}
          loadingLabel="Abrindo…"
          icon={<MapPin size={18} color={colors.onPrimary} />}
          onPress={onCheckIn}
          style={styles.mainAction}
        />
      </View>
      <AppButton label="Ver a ordem de serviço" variant="ghost" size="sm" block onPress={onOpen} />
    </View>
  );
}

/** Hora atual, refeita ao voltar para a tela ou para o app: a aba fica montada de um dia para o outro. */
function useCurrentDay() {
  const [now, setNow] = useState(() => Date.now());
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      setNow(Date.now());
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") setNow(Date.now());
      });
      return () => {
        setFocused(false);
        subscription.remove();
      };
    }, [])
  );
  return { now, focused };
}

function longDay(at: number): string {
  const label = new Date(at).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** "4 visitas hoje, 1 feita". A próxima só conta se for de hoje. */
function headline(day: ReturnType<typeof planDay>, now: number): string {
  const done = day.done.length + day.waiting.length;
  const nextToday = day.next && dayLabel(day.next.date) === dayLabel(now) ? 1 : 0;
  const total = done + day.active.length + day.rest.length + nextToday;
  if (total === 0) return "Nenhuma visita hoje";
  const visits = `${plural(total, "visita")} hoje`;
  return done === 0 ? visits : `${visits}, ${plural(done, "feita")}`;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scroll: { paddingBottom: 48 },
  header: { gap: space.xs, paddingHorizontal: space.xl, paddingBottom: 72, backgroundColor: colors.primaryDeep },
  headerTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  content: { marginTop: -52, paddingHorizontal: space.lg, gap: space.lg },
  nextCard: { gap: space.md, padding: space.xl, borderRadius: radius.lg, backgroundColor: colors.surface, ...shadow.md },
  nextTop: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  nextWhen: { ...type.eyebrow, color: colors.primary },
  nextText: { gap: space.xs },
  nextActions: { flexDirection: "row", gap: space.sm },
  action: { flex: 1 },
  mainAction: { flex: 2 },
  detail: { ...type.body, color: colors.textSecondary },
  group: { gap: space.sm },
  section: { paddingHorizontal: 2, paddingTop: 0, paddingBottom: 0 },
});
