import { useRouter, type Href } from "expo-router";
import { FlatList, StyleSheet, Text, View } from "react-native";

import { BigAction } from "@/components/campo/field-ui";
import { ObraListItem } from "@/components/campo/obra-list-item";
import { PendingBanner } from "@/components/campo/pending-banner";
import type { useMyObras } from "@/components/campo/use-my-obras";
import { Banner, EmptyState, LoadingState } from "@/components/ui";
import { colors, fieldContent, space, type } from "@/lib/field-theme";
import { BuildingsIcon, MagnifyingGlassIcon, WifiSlashIcon } from "@/lib/icons";

/** Obras do técnico, para ele dizer em qual está. A atual vem primeiro, em destaque. */
export function MyObrasList({ mine, onChosen }: { mine: ReturnType<typeof useMyObras>; onChosen: () => void }) {
  const router = useRouter();
  const { obras, current, fromCache, unavailable, choose } = mine;
  const openPending = () => router.push("/campo/pendentes" as Href);

  if (obras === undefined) {
    return (
      <View style={styles.centered}>
        <PendingBanner onPress={openPending} />
        {unavailable ? (
          <View style={styles.offline}>
            <WifiSlashIcon size={40} color={colors.icon} weight="fill" />
            <Text style={styles.offlineText}>Sem internet. Abra o app com sinal uma vez.</Text>
          </View>
        ) : (
          <LoadingState message="Carregando suas obras…" />
        )}
      </View>
    );
  }

  const sorted = current
    ? [...obras].sort((a, b) => Number(b._id === current._id) - Number(a._id === current._id))
    : obras;

  return (
    <FlatList
      data={sorted}
      keyExtractor={(item) => item._id}
      contentContainerStyle={styles.list}
      ListHeaderComponent={
        <View style={styles.header}>
          {fromCache ? (
            <Banner
              tone="warning"
              icon={<WifiSlashIcon size={18} color={colors.warning} weight="fill" />}
              title="Sem conexão"
              detail="Mostrando a lista salva no aparelho."
            />
          ) : null}
          <PendingBanner onPress={openPending} />
          {obras.length > 1 ? <Text style={styles.question}>Em qual obra você está?</Text> : null}
        </View>
      }
      renderItem={({ item }) => (
        <ObraListItem
          project={item}
          highlight={item._id === current?._id}
          onPress={() => void choose(item._id).then(onChosen)}
        />
      )}
      ListEmptyComponent={
        <EmptyState
          icon={<BuildingsIcon size={28} color={colors.primary} weight="fill" />}
          title="Nenhuma obra na sua lista"
          description="Quando a engenharia incluir você numa obra, ela aparece aqui. Para uma obra fora da lista, use Outra obra."
        />
      }
      ListFooterComponent={
        <View style={styles.footer}>
          <BigAction
            variant="soft"
            size="md"
            label="Outra obra"
            icon={MagnifyingGlassIcon}
            onPress={() => router.push("/campo/outras-obras" as Href)}
          />
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, ...fieldContent },
  offline: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.md, paddingHorizontal: space.xl },
  offlineText: { ...type.body, textAlign: "center", color: colors.textSecondary },
  list: fieldContent,
  header: { gap: space.md },
  question: { ...type.title, color: colors.text },
  footer: { gap: space.lg, paddingTop: space.sm },
});
