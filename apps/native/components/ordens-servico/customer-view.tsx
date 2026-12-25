import { useAuth } from "@clerk/expo";
import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { SERVICE_ORDER_TYPE_LABELS } from "@rlpapp/shared/manutencao/serviceOrders";
import type { FunctionReturnType } from "convex/server";
import { useRouter, type Href } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { BigAction, BigRow, DeepCard, GroupTitle, IconBox } from "@/components/campo/field-ui";
import { VisitStart } from "@/components/ordens-servico/visit-start";
import { Banner, EmptyState, LoadingState, Surface } from "@/components/ui";
import { colors, fonts, space, type } from "@/lib/field-theme";
import { plural } from "@/lib/format";
import { BuildingsIcon, NavigationArrowIcon, SnowflakeIcon, WarningIcon } from "@/lib/icons";
import { mapsSearchUrl, openUrl } from "@/lib/links";
import { dayLabel, durationLabel, hourLabel, isSameVisit, whenLabel } from "@/lib/service-order-agenda";
import { useCachedQuery } from "@/lib/use-cached-query";
import { useFieldAgenda, useFieldCatalog } from "@/lib/use-field-orders";
import { useNow } from "@/lib/use-now";
import { useServiceVisits } from "@/lib/use-service-visits";

type CustomerHistory = NonNullable<FunctionReturnType<typeof api.serviceOrdersField.customer>>;
type PastVisit = CustomerHistory["visits"][number];

/** O cliente antes do check-in: como chegar, o que ficou pendente e o que já foi feito lá. */
export function CustomerView({ customerId }: { customerId: Id<"customers"> }) {
  const router = useRouter();
  const { userId } = useAuth();
  const now = useNow();
  const { data: catalog, cacheChecked: catalogChecked } = useFieldCatalog();
  const { data: agenda } = useFieldAgenda();
  const visits = useServiceVisits(userId) ?? [];
  const { data: history, cacheChecked } = useCachedQuery(
    userId ? `os-cliente:${userId}:${customerId}` : null,
    api.serviceOrdersField.customer,
    { customerId }
  );

  // Sem sinal, o nome e o endereço vêm da lista guardada no aparelho.
  const customer = history ?? catalog?.customers.find((item) => item._id === customerId);
  if (!customer) {
    if (history === undefined && !(cacheChecked && catalogChecked)) return <LoadingState />;
    return (
      <EmptyState
        icon={<BuildingsIcon size={26} color={colors.primary} weight="fill" />}
        title={history === null ? "Cliente não encontrado" : "Sem conexão para abrir este cliente"}
        style={styles.empty}
      />
    );
  }

  const { address } = customer;
  const active = visits.filter((visit) => visit.customerId === customerId && !visit.finishedAt);
  const scheduled = (agenda?.open ?? []).filter(
    (order) => order.customerId === customerId && !visits.some((visit) => isSameVisit(order, visit))
  );
  // Marcada para outro dia não impede a de agora; a de hoje ou atrasada, sim.
  const openNow = active.length > 0 || scheduled.some((order) => order.date <= now || dayLabel(order.date) === dayLabel(now));
  const pending = history?.visits.filter((visit) => visit.pendingOpen) ?? [];
  const past = history?.visits.filter((visit) => !visit.pendingOpen) ?? [];
  const units = history?.units.filter((unit) => unit.equipment.length > 0) ?? [];

  return (
    <VisitStart customer={{ _id: customerId, name: customer.name, address: address ?? undefined }} another={openNow}>
      <DeepCard>
        <View style={styles.head}>
          <Text style={styles.name}>{customer.name}</Text>
          {address ? <Text style={styles.address}>{address}</Text> : null}
        </View>
        {address ? (
          <BigAction
            size="md"
            variant="onDeepSoft"
            icon={NavigationArrowIcon}
            label="Rota"
            onPress={() => openUrl(mapsSearchUrl(address))}
          />
        ) : null}
      </DeepCard>

      {active.length + scheduled.length > 0 ? (
        <View style={styles.group}>
          <GroupTitle title="Já aberta para você" tone="info" />
          {active.map((visit) => (
            <BigRow
              key={visit.clientId}
              state="active"
              when={hourLabel(visit.checkIn.at)}
              title="Continuar a visita"
              onPress={() => router.replace(`/os/visita/${visit.clientId}` as Href)}
            />
          ))}
          {scheduled.map((order) => (
            <BigRow
              key={order._id}
              when={whenLabel(order.date, now)}
              title={SERVICE_ORDER_TYPE_LABELS[order.type]}
              subtitle={order.description}
              onPress={() => router.push(`/os/${order._id}` as Href)}
            />
          ))}
        </View>
      ) : null}

      {pending.length > 0 ? (
        <View style={styles.group}>
          <GroupTitle title="Pendências" tone="warning" />
          {pending.map((visit) => (
            <Banner
              key={visit._id}
              tone="warning"
              icon={<WarningIcon size={26} color={colors.warning} weight="fill" />}
              title={visit.pendingNote ?? "Pendência sem descrição"}
              detail={[dayLabel(visit.date), visit.technicianName].filter(Boolean).join(" · ")}
            />
          ))}
        </View>
      ) : null}

      {past.length > 0 ? (
        <View style={styles.group}>
          <GroupTitle title="Últimas visitas" />
          {past.map((visit) => (
            <PastVisitRow key={visit._id} visit={visit} now={now} onOpen={() => router.push(`/os/${visit._id}` as Href)} />
          ))}
        </View>
      ) : null}

      {units.map((unit) => (
        <EquipmentGroup key={unit._id} unit={unit} />
      ))}

      {history === undefined ? (
        cacheChecked ? (
          <Text style={styles.note}>O histórico deste cliente aparece quando houver sinal. O check-in funciona sem ele.</Text>
        ) : (
          <LoadingState />
        )
      ) : history && history.visits.length === 0 ? (
        <Text style={styles.note}>Primeira visita registrada neste cliente.</Text>
      ) : null}
    </VisitStart>
  );
}

function PastVisitRow({ visit, now, onOpen }: { visit: PastVisit; now: number; onOpen: () => void }) {
  const [open, setOpen] = useState(false);
  const summary = [
    visit.mine ? null : visit.technicianName,
    visit.minutes === null ? null : durationLabel(visit.minutes * 60_000),
  ]
    .filter(Boolean)
    .join(" · ");
  // A visita de um colega não abre inteira: o relato dele aparece aqui mesmo.
  const report = !visit.mine && visit.report ? visit.report : null;
  return (
    <View style={styles.past}>
      <BigRow
        when={whenLabel(visit.date, now)}
        title={SERVICE_ORDER_TYPE_LABELS[visit.type]}
        subtitle={summary}
        trailing={visit.mine || report ? undefined : <View />}
        onPress={visit.mine ? onOpen : report ? () => setOpen(!open) : undefined}
      />
      {open && report ? (
        <Surface>
          <Text style={[type.body, { color: colors.text }]}>{report}</Text>
        </Surface>
      ) : null}
    </View>
  );
}

function EquipmentGroup({ unit }: { unit: CustomerHistory["units"][number] }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.group}>
      <BigRow
        leading={<IconBox icon={SnowflakeIcon} size={44} />}
        title={plural(unit.equipment.length, "equipamento")}
        subtitle={unit.name}
        onPress={() => setOpen(!open)}
      />
      {open ? (
        <Surface style={styles.equipment}>
          {unit.equipment.map((item) => (
            <Text key={item._id} style={[type.body, { color: colors.text }]}>
              {[item.tag, item.environment, item.description].filter(Boolean).join(" · ")}
            </Text>
          ))}
        </Surface>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { margin: space.screen },
  head: { gap: 2 },
  name: { fontSize: 27, lineHeight: 33, fontFamily: fonts.heavy, letterSpacing: -0.3, color: colors.onDeep },
  address: { ...type.bodySm, fontSize: 17, lineHeight: 23, color: colors.onDeepSoft },
  group: { gap: space.sm },
  past: { gap: space.xs },
  equipment: { gap: space.sm },
  note: { ...type.bodySm, color: colors.textSecondaryOnBg, textAlign: "center" },
});
