import { api } from "@rlpapp/backend/convex/_generated/api";
import { usePaginatedQuery, useQuery } from "convex/react";
import { useRouter, type Href } from "expo-router";
import { Cpu, ScanLine } from "lucide-react-native";
import { useMemo, useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";

import { StatusBadge } from "@/components/engenharia/status-badge";
import { AppButton, Chips, EmptyState, LoadingState, MetricStrip, SearchField, Surface } from "@/components/ui";
import { EQUIPMENT_STATUS_LABELS, type EquipmentStatus } from "@/lib/equipment-status";
import { usePackedQuery } from "@/lib/use-packed-query";
import { formatShortDateTime } from "@/lib/format";
import { colors, space, type } from "@/lib/theme";

type Filter = "todos" | EquipmentStatus;

const PAGE = 40;

/** Equipamentos cadastrados em campo (ficha G2), com status e busca. */
export default function EquipamentosScreen() {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("todos");
  const [search, setSearch] = useState("");
  const counts = useQuery(api.equipment.counts, {});
  // Sem filtro a lista vem em páginas; busca e filtro precisam da lista toda.
  const filtering = filter !== "todos" || search.trim() !== "";
  const recent = usePaginatedQuery(api.equipment.listPage, {}, { initialNumItems: PAGE });
  const all = usePackedQuery(api.equipment.list, filtering ? {} : "skip");
  const list = filtering ? all : recent.results;

  const visible = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pt-BR");
    return (list ?? [])
      .filter((e) => filter === "todos" || e.status === filter)
      .filter((e) => !term || [e.description, e.tag, e.location].some((v) => v?.toLocaleLowerCase("pt-BR").includes(term)));
  }, [list, filter, search]);

  if (counts === undefined || (!filtering && recent.status === "LoadingFirstPage")) {
    return <LoadingState message="Carregando equipamentos…" />;
  }

  return (
    <FlatList
      style={{ backgroundColor: colors.bg }}
      data={visible}
      keyExtractor={(e) => e._id}
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
      onEndReachedThreshold={0.4}
      onEndReached={() => {
        if (!filtering && recent.status === "CanLoadMore") recent.loadMore(PAGE);
      }}
      ListHeaderComponent={
        <View style={styles.header}>
          <MetricStrip
            items={[
              { label: "Cadastrados", value: counts.total },
              { label: "Operacionais", value: counts.operational },
              { label: "Atenção", value: counts.warning },
              { label: "Erro", value: counts.error },
            ]}
          />
          <AppButton label="Escanear etiqueta" variant="secondary" block icon={<ScanLine size={18} color={colors.text} />} onPress={() => router.push("/scanner")} />
          <SearchField value={search} onChangeText={setSearch} placeholder="Descrição ou local" />
          <Chips<Filter>
            active={filter}
            onChange={setFilter}
            style={{ paddingHorizontal: 0 }}
            items={[{ key: "todos", label: "Todos" }, ...(Object.keys(EQUIPMENT_STATUS_LABELS) as EquipmentStatus[]).map((s) => ({ key: s, label: EQUIPMENT_STATUS_LABELS[s], count: counts[s] }))]}
          />
        </View>
      }
      renderItem={({ item }) => (
        <Surface onPress={() => router.push(`/equipamento-eng/${item._id}` as Href)} accessibilityLabel={item.description ?? "Equipamento"}>
          <View style={styles.row}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={[type.bodyStrong, { color: colors.text }]} numberOfLines={2}>
                {item.description || "Equipamento sem descrição"}
              </Text>
              <Text style={[type.caption, { color: colors.textSecondary }]}>Cadastrado {formatShortDateTime(item.createdAt)}</Text>
            </View>
            <StatusBadge status={item.status} />
          </View>
        </Surface>
      )}
      ListEmptyComponent={list === undefined ? <LoadingState message="Carregando equipamentos…" /> : <EmptyState icon={<Cpu size={28} color={colors.primary} />} title={search || filter !== "todos" ? "Nada com estes filtros" : "Nenhum equipamento cadastrado"} description={search || filter !== "todos" ? undefined : "Os equipamentos cadastrados pelos técnicos em campo aparecem aqui."} />}
    />
  );
}

const styles = StyleSheet.create({
  list: { padding: space.screen, paddingBottom: 48, gap: space.sm },
  header: { gap: space.md, marginBottom: space.xs },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
});
