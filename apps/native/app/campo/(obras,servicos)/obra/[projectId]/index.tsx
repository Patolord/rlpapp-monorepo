import { api } from "@rlpapp/backend/convex/_generated/api";
import { useQuery } from "convex/react";
import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useEffect } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { BigAction, BigTile, DeepCard, DeepProgress } from "@/components/campo/field-ui";
import { obraSubtitle, obraTitle, useFieldObra } from "@/components/campo/obra";
import { PendingBanner } from "@/components/campo/pending-banner";
import { AppButton, Banner, EmptyState, LoadingState } from "@/components/ui";
import { setLastFieldObra } from "@/lib/field-cache";
import { colors, fieldContent, fonts, space, type } from "@/lib/field-theme";
import {
  BuildingsIcon,
  ClockCounterClockwiseIcon,
  MapTrifoldIcon,
  PackageIcon,
  QrCodeIcon,
  SnowflakeIcon,
  UsersThreeIcon,
  WarningIcon,
  WrenchIcon,
} from "@/lib/icons";
import { useOnline } from "@/lib/use-online";

/** Uma obra aberta pela lista: Escanear em destaque e os caminhos dela em blocos. */
export default function ObraHubScreen() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const router = useRouter();
  const online = useOnline();
  const obra = useFieldObra(projectId);

  // Estoque exige atribuição à obra (a query lança "acesso negado" para quem
  // só está de passagem), então só roda com `assigned`.
  const assignedId = obra != null && obra.assigned ? obra._id : null;
  const balances = useQuery(
    api.inventoryRequests.listObraBalances,
    assignedId ? { projectId: assignedId } : "skip"
  );
  const depleted = balances?.filter((b) => b.quantity <= 0).length ?? 0;

  useEffect(() => {
    // Obra fora da lista é só de passagem: não vira a obra atual da pessoa.
    if (obra?.assigned) void setLastFieldObra(obra._id);
  }, [obra]);

  function go(pathname: `/campo/obra/[projectId]/${string}`) {
    router.push({ pathname, params: { projectId: projectId! } } as Href);
  }

  if (obra === undefined) {
    return online ? (
      <LoadingState label="Carregando obra…" />
    ) : (
      <View style={styles.centered}>
        <Text style={styles.centeredText}>Sem internet. Conecte para abrir esta obra.</Text>
      </View>
    );
  }

  if (obra === null) {
    return (
      <View style={styles.centered}>
        <EmptyState
          icon={<BuildingsIcon size={28} color={colors.primary} weight="fill" />}
          title="Obra não encontrada"
          description="Ela foi arquivada ou não existe mais."
          action={<AppButton variant="secondary" label="Voltar" onPress={() => router.replace("/campo" as Href)} />}
        />
      </View>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: obraTitle(obra) }} />
      <ScrollView contentContainerStyle={fieldContent} showsVerticalScrollIndicator={false}>
        {!obra.assigned ? (
          <Banner
            tone="info"
            icon={<WarningIcon size={24} color={colors.primary} weight="fill" />}
            title="Você não está nesta obra"
          />
        ) : null}
        <PendingBanner onPress={() => router.push("/campo/pendentes" as Href)} />

        <DeepCard>
          <Text style={styles.client}>{obraSubtitle(obra) ?? obra.address ?? "Equipamentos"}</Text>
          {obra.qrCount > 0 ? (
            <View style={styles.progress}>
              <DeepProgress done={obra.registeredCount} total={obra.qrCount} />
              <Text style={styles.count}>
                {obra.registeredCount} de {obra.qrCount} equipamentos
              </Text>
            </View>
          ) : null}
        </DeepCard>

        <BigAction size="hero" label="Escanear" icon={QrCodeIcon} onPress={() => go("/campo/obra/[projectId]/scanner")} />
        {obra.assigned ? (
          <BigAction
            variant="soft"
            label="Serviços a fazer"
            icon={WrenchIcon}
            onPress={() => go("/campo/obra/[projectId]/servicos")}
          />
        ) : null}

        {/* Projetos, equipe e estoque exigem atribuição à obra. */}
        {obra.assigned ? (
          <>
            <View style={styles.pair}>
              <BigTile label="Projetos" icon={MapTrifoldIcon} onPress={() => go("/campo/obra/[projectId]/documentos")} />
              <BigTile label="Equipe" icon={UsersThreeIcon} onPress={() => go("/campo/obra/[projectId]/equipe")} />
            </View>
            <View style={styles.pair}>
              <BigTile
                label="Estoque"
                icon={PackageIcon}
                tone="warning"
                badge={depleted > 0 ? `${depleted} em falta` : null}
                onPress={() => go("/campo/obra/[projectId]/estoque")}
              />
              <BigTile
                label="Equipamentos"
                icon={SnowflakeIcon}
                tone="success"
                onPress={() => go("/campo/obra/[projectId]/etiquetas")}
              />
            </View>
          </>
        ) : (
          <View style={styles.pair}>
            <BigTile
              label="Equipamentos"
              icon={SnowflakeIcon}
              tone="success"
              onPress={() => go("/campo/obra/[projectId]/etiquetas")}
            />
            <BigTile
              label="Registros"
              icon={ClockCounterClockwiseIcon}
              onPress={() => go("/campo/obra/[projectId]/registros")}
            />
          </View>
        )}
        {obra.assigned ? (
          <AppButton
            variant="ghost"
            label="Meus registros nesta obra"
            onPress={() => go("/campo/obra/[projectId]/registros")}
          />
        ) : null}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, justifyContent: "center", paddingHorizontal: space.screen },
  centeredText: { ...type.body, textAlign: "center", color: colors.textSecondary },
  client: { fontSize: 24, lineHeight: 30, fontFamily: fonts.heavy, color: colors.onDeep },
  progress: { gap: 10 },
  count: { fontSize: 18, lineHeight: 23, fontFamily: fonts.heavy, color: colors.onDeep },
  pair: { flexDirection: "row", gap: space.md },
});
