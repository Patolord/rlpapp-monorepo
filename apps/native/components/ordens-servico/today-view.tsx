import { useAuth } from "@clerk/expo";
import { mapsRouteUrl } from "@rlpapp/shared/manutencao/route";
import { SERVICE_ORDER_TYPE_LABELS } from "@rlpapp/shared/manutencao/serviceOrders";
import { visitTitle } from "@rlpapp/shared/manutencao/sites";
import { useRouter, type Href } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { BigAction, BigRow, DeepCard, DeepProgress, IconBox, StatusPill } from "@/components/campo/field-ui";
import { OfflineBanner } from "@/components/campo/offline-banner";
import { PendingBanner } from "@/components/campo/pending-banner";
import { FieldHeader } from "@/components/navigation/field-header";
import { BellButton } from "@/components/notifications/bell-button";
import { LoadingState } from "@/components/ui";
import { colors, fieldContent, fonts, radius, space, type } from "@/lib/field-theme";
import { plural } from "@/lib/format";
import { CaretRightIcon, NavigationArrowIcon, PlusIcon, WarningIcon } from "@/lib/icons";
import { mapsSearchUrl, openUrl } from "@/lib/links";
import { dayLabel, durationLabel, hourLabel, planDay, turnLabel, whenLabel } from "@/lib/service-order-agenda";
import { checkedEquipment } from "@/lib/service-visit-form";
import type { OpenServiceOrder, ServiceVisit } from "@/lib/service-visits";
import { cacheTimeLabel } from "@/lib/use-cached-query";
import { useFieldAgenda, useStartVisit } from "@/lib/use-field-orders";
import { useNow } from "@/lib/use-now";
import { useServiceVisits } from "@/lib/use-service-visits";

/** Tela inicial da área de Manutenção: para onde ir agora e o resto do dia. */
export function TodayView() {
  const router = useRouter();
  const { userId } = useAuth();
  const { data: agenda, fromCache, cachedAt, cacheChecked } = useFieldAgenda();
  const visits = useServiceVisits(userId);
  const { starting, startOrder } = useStartVisit("push");
  const now = useNow();

  const loading = visits === undefined || (agenda === undefined && !cacheChecked);
  const day = loading ? null : planDay(agenda ?? { open: [], recent: [] }, visits, now);
  const pendingOrders = agenda?.recent.filter((order) => order.pendingOpen) ?? [];
  const newVisit = () => router.push("/os/nova" as Href);
  // O que falta hoje, na ordem da rota, para abrir o trajeto inteiro no mapa.
  const stops = day ? [day.next, ...day.rest].filter((order) => order && day.turns.has(order._id) && order.address) : [];
  const dayRoute = stops.length > 1 ? mapsRouteUrl(stops as OpenServiceOrder[]) : null;
  // Sem nada marcado nem em andamento, abrir a visita ao chegar é a ação da tela.
  const free = day !== null && day.active.length === 0 && day.next === null;
  const openVisit = (clientId: string) => router.push(`/os/visita/${clientId}` as Href);
  const openOrder = (orderId: string) => router.push(`/os/${orderId}` as Href);

  return (
    <View style={styles.screen}>
      <FieldHeader title={day ? headline(day, now) : "Suas visitas"} right={<BellButton />} />
      <ScrollView contentContainerStyle={fieldContent} showsVerticalScrollIndicator={false}>
        {day?.active.map((visit) => (
          <ActiveVisit key={visit.clientId} visit={visit} now={now} onContinue={() => openVisit(visit.clientId)} />
        ))}
        {day && day.active.length > 0 ? null : day?.next ? (
          <NextCustomer
            order={day.next}
            turn={day.turns.get(day.next._id)}
            now={now}
            starting={starting}
            onOpen={() => openOrder(day.next!._id)}
            onCheckIn={() => void startOrder(day.next!)}
          />
        ) : loading ? (
          <LoadingState />
        ) : (
          <DeepCard>
            <View>
              <Text style={styles.client}>Chegou no cliente?</Text>
              <Text style={styles.detail}>
                {agenda ? "Nada marcado. Abra a visita na chegada." : "A agenda ainda não foi baixada neste aparelho."}
              </Text>
            </View>
            <BigAction label="Nova visita" icon={PlusIcon} variant="onDeep" onPress={newVisit} />
          </DeepCard>
        )}

        {dayRoute ? (
          <BigAction
            size="md"
            variant="soft"
            icon={NavigationArrowIcon}
            label={`Rota do dia · ${stops.length} paradas`}
            onPress={() => openUrl(dayRoute)}
          />
        ) : null}
        {day === null || free ? null : (
          <View style={styles.pair}>
            {day.late.length > 0 ? (
              <BigAction
                size="md"
                variant="danger"
                icon={WarningIcon}
                label={plural(day.late.length, "atrasada")}
                onPress={() => router.navigate("/campo/os" as Href)}
                style={styles.grow}
              />
            ) : null}
            <BigAction size="md" variant="soft" icon={PlusIcon} label="Nova visita" onPress={newVisit} style={styles.grow} />
          </View>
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
              title={visitTitle(order)}
              trailing={pending ? <StatusPill label="Com pendência" tone="warning" /> : undefined}
              onPress={() => openOrder(order._id)}
            />
          );
        })}
        {day?.waiting.map((visit) => (
          <BigRow
            key={visit.clientId}
            when={hourLabel(visit.checkIn.at)}
            title={visitTitle(visit)}
            subtitle={visit.error}
            trailing={<StatusPill label={visit.error ? "Com erro" : "Na fila"} tone={visit.error ? "danger" : "warning"} />}
            onPress={() => openVisit(visit.clientId)}
          />
        ))}
        {day?.rest.map((order) => (
          <BigRow
            key={order._id}
            when={turnLabel(order, day.turns.get(order._id) ?? 1, now)}
            title={visitTitle(order)}
            onPress={() => openOrder(order._id)}
          />
        ))}

        {pendingOrders.length > 0 ? (
          <BigRow
            leading={<IconBox icon={WarningIcon} tone="warning" size={44} />}
            title={plural(pendingOrders.length, "pendência aberta", "pendências abertas")}
            onPress={() => router.navigate("/campo/os" as Href)}
          />
        ) : null}
      </ScrollView>
    </View>
  );
}

function ActiveVisit({ visit, now, onContinue }: { visit: ServiceVisit; now: number; onContinue: () => void }) {
  const checked = checkedEquipment(visit);
  return (
    <DeepCard style={styles.active}>
      <Text style={styles.activeHour} accessibilityLabel={`No cliente há ${durationLabel(now - visit.checkIn.at)}`}>
        {durationLabel(now - visit.checkIn.at)}
      </Text>
      <View style={styles.texts}>
        <Text style={styles.client}>{visitTitle(visit)}</Text>
        <Text style={styles.detail}>Check-in {hourLabel(visit.checkIn.at)}</Text>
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
  turn,
  now,
  starting,
  onOpen,
  onCheckIn,
}: {
  order: OpenServiceOrder;
  /** A vez dela hoje; ausente quando é de outro dia. */
  turn?: number;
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
          <Text style={styles.nextHour}>
            {turn ? turnLabel(order, turn, now) : whenLabel(order.date, now)}
          </Text>
          <View style={styles.tag}>
            <Text style={styles.tagText}>{SERVICE_ORDER_TYPE_LABELS[order.type]}</Text>
          </View>
        </View>
        <View style={styles.clientRow}>
          <View style={styles.texts}>
            <Text style={styles.client}>{visitTitle(order)}</Text>
            {today ? null : (
              <Text style={styles.detail}>
                {dayLabel(order.date)}, {hourLabel(order.date)}
              </Text>
            )}
            {address ? <Text style={styles.detail}>{address}</Text> : null}
            {order.siteNotes ? <Text style={styles.detail}>{order.siteNotes}</Text> : null}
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
