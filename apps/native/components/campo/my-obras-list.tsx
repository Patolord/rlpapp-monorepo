import { useRouter, type Href } from "expo-router";
import { Building2, Search, WifiOff } from "lucide-react-native";
import { FlatList, StyleSheet, Text, View } from "react-native";

import { BigAction } from "@/components/campo/field-ui";
import { ObraListItem } from "@/components/campo/obra-list-item";
import { PendingBanner } from "@/components/campo/pending-banner";
import type { useMyObras } from "@/components/campo/use-my-obras";
import { Banner, EmptyState, LoadingState } from "@/components/ui";
import { colors, space, type } from "@/lib/theme";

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
            <WifiOff size={40} color={colors.icon} />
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
              icon={<WifiOff size={18} color={colors.warning} />}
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
          icon={<Building2 size={28} color={colors.primary} />}
          title="Nenhuma obra na sua lista"
          description="Quando a engenharia incluir você numa obra, ela aparece aqui. Para uma obra fora da lista, use Outra obra."
        />
      }
      ListFooterComponent={
        <View style={styles.footer}>
          <BigAction
            variant="secondary"
            size="md"
            label="Outra obra"
            icon={<Search size={22} color={colors.text} strokeWidth={2.2} />}
            onPress={() => router.push("/campo/outras-obras" as Href)}
            style={styles.otherObra}
          />
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, padding: space.lg, gap: space.lg },
  offline: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.md, paddingHorizontal: space.xl },
  offlineText: { ...type.body, textAlign: "center", color: colors.textSecondary },
  list: { padding: space.lg, paddingBottom: 48, gap: space.md },
  header: { gap: space.md },
  question: { ...type.title, color: colors.text },
  footer: { gap: space.lg, paddingTop: space.sm },
  otherObra: { borderStyle: "dashed", borderWidth: 2, borderColor: colors.borderStrong },
});
