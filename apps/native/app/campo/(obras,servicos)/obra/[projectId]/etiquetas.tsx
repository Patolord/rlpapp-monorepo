import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { usePaginatedQuery } from "convex/react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, StyleSheet, TextInput, View } from "react-native";

import { EmptyState, LoadingState } from "@/components/ui";
import { BigRow, StatusPill } from "@/components/campo/field-ui";
import { EQUIPMENT_STATUS_LABELS, EQUIPMENT_STATUS_TONE as STATUS_TONE } from "@/lib/equipment-status";
import { colors, fieldContent, fonts, radius, space } from "@/lib/field-theme";
import { MagnifyingGlassIcon, QrCodeIcon } from "@/lib/icons";

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/** Equipamentos (etiquetas QR) da obra: busca e uma linha grande por item. */
export default function ObraEtiquetasScreen() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const router = useRouter();
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search.trim(), 300);

  const { results, status, loadMore } = usePaginatedQuery(
    api.technicianPortal.listBrowsableQrsByProject,
    {
      projectId: projectId as Id<"projects">,
      search: debouncedSearch || undefined,
      filter: "all",
    },
    { initialNumItems: 30 }
  );

  return (
    <View style={styles.screen}>
      <View style={styles.searchWrap}>
        <View style={styles.search}>
          <MagnifyingGlassIcon size={24} color={colors.icon} weight="bold" />
          <TextInput
            style={styles.searchInput}
            placeholder="Buscar"
            placeholderTextColor={colors.textMuted}
            value={search}
            onChangeText={setSearch}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            accessibilityLabel="Buscar equipamento"
          />
        </View>
      </View>

      {status === "LoadingFirstPage" ? (
        <LoadingState label="Carregando…" />
      ) : (
        <FlatList
          data={results}
          keyExtractor={(item) => item._id}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          onEndReached={() => {
            if (status === "CanLoadMore") loadMore(30);
          }}
          onEndReachedThreshold={0.5}
          renderItem={({ item }) => (
            <BigRow
              title={item.equipmentId ? (item.description ?? item.token) : "Etiqueta livre"}
              subtitle={item.equipmentId ? item.ambiente : item.token}
              trailing={
                !item.equipmentId ? (
                  <StatusPill label="Cadastrar" tone="neutral" />
                ) : item.status ? (
                  <StatusPill label={EQUIPMENT_STATUS_LABELS[item.status]} tone={STATUS_TONE[item.status]} />
                ) : undefined
              }
              onPress={() =>
                router.push({
                  pathname: "/campo/obra/[projectId]/equipamento/[token]",
                  params: { projectId: projectId!, token: item.token },
                })
              }
            />
          )}
          ListEmptyComponent={
            <EmptyState
              icon={<QrCodeIcon size={28} color={colors.primary} weight="fill" />}
              title={debouncedSearch ? "Nada com essa busca" : "Nenhuma etiqueta nesta obra"}
              description={debouncedSearch ? "Confira o código ou o nome e tente de novo." : "Quando a engenharia enviar etiquetas para a obra, elas aparecem aqui."}
            />
          }
          ListFooterComponent={
            status === "LoadingMore" ? <ActivityIndicator color={colors.primary} style={{ paddingVertical: space.lg }} /> : null
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  searchWrap: { paddingHorizontal: space.screen, paddingBottom: space.md },
  search: {
    height: 60,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  searchInput: { flex: 1, fontSize: 18, fontFamily: fonts.bold, color: colors.text },
  list: fieldContent,
});
