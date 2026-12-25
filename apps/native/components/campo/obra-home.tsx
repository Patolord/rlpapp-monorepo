import { useAuth } from "@clerk/expo";
import { api } from "@rlpapp/backend/convex/_generated/api";
import { useRouter, type Href } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BigAction, BigTile, DeepCard, DeepProgress } from "@/components/campo/field-ui";
import { obraSubtitle, obraTitle } from "@/components/campo/obra";
import { OfflineBanner } from "@/components/campo/offline-banner";
import { PendingBanner } from "@/components/campo/pending-banner";
import { AvatarStack } from "@/components/campo/person-avatar";
import type { MyObra } from "@/components/campo/use-my-obras";
import { BellButton } from "@/components/notifications/bell-button";
import { colors, fieldContent, fonts, radius, space, type } from "@/lib/field-theme";
import { isNewDocument } from "@/lib/field-documents";
import {
  CaretDownIcon,
  MapPinIcon,
  MapTrifoldIcon,
  PackageIcon,
  SnowflakeIcon,
  UsersThreeIcon,
  WrenchIcon,
} from "@/lib/icons";
import { useCachedQuery } from "@/lib/use-cached-query";

/** Tela inicial da área de Obra: em que obra a pessoa está e os quatro caminhos dela. */
export function ObraHome({ obra, canChange }: { obra: MyObra; canChange: boolean }) {
  const router = useRouter();
  const { userId } = useAuth();
  const args = { projectId: obra._id };
  const team = useCachedQuery(userId ? `obra-equipe:${userId}:${obra._id}` : null, api.fieldServices.listTeam, args).data;
  // Mesma cópia da tela Projetos.
  const documents = useCachedQuery(
    userId ? `docs:${userId}:${obra._id}` : null,
    api.projectDocuments.listForTechnician,
    args
  ).data;

  const go = (screen: string) => router.push(`/campo/obra/${obra._id}/${screen}` as Href);
  const now = Date.now();
  const fresh = documents?.filter((document) => isNewDocument(document, now)).length ?? 0;

  return (
    <View style={styles.screen}>
      <ObraSwitcher onPress={canChange ? () => router.push("/campo/minhas-obras" as Href) : undefined} />
      <ScrollView contentContainerStyle={fieldContent} showsVerticalScrollIndicator={false}>
        <DeepCard style={styles.hero}>
          <View style={styles.heroText}>
            <Text style={styles.name} accessibilityRole="header" numberOfLines={3}>
              {obraTitle(obra)}
            </Text>
            <Text style={styles.address} numberOfLines={2}>
              {obra.address ?? obraSubtitle(obra) ?? ""}
            </Text>
          </View>
          {obra.qrCount > 0 ? (
            <>
              <DeepProgress done={obra.registeredCount} total={obra.qrCount} height={16} />
              <Text style={styles.count}>
                {obra.registeredCount} de {obra.qrCount} equipamentos
              </Text>
            </>
          ) : null}
        </DeepCard>

        <OfflineBanner detail="Mostrando o que está salvo no aparelho." />
        <PendingBanner onPress={() => router.push("/campo/pendentes" as Href)} />

        <BigAction
          label="Serviços a fazer"
          icon={WrenchIcon}
          onPress={() => router.navigate("/campo/servicos" as Href)}
        />
        <View style={styles.pair}>
          <BigTile
            label="Projetos"
            icon={MapTrifoldIcon}
            badge={fresh > 0 ? `${fresh} ${fresh === 1 ? "novo" : "novos"}` : null}
            onPress={() => go("documentos")}
          />
          <BigTile
            label="Equipe"
            icon={UsersThreeIcon}
            art={team && team.members.length > 0 ? <AvatarStack names={team.members.map((member) => member.name)} /> : undefined}
            onPress={() => go("equipe")}
          />
        </View>
        <View style={styles.pair}>
          <BigTile label="Estoque" icon={PackageIcon} tone="warning" onPress={() => go("estoque")} />
          <BigTile label="Equipamentos" icon={SnowflakeIcon} tone="success" onPress={() => go("etiquetas")} />
        </View>
      </ScrollView>
    </View>
  );
}

/** Topo da área: diz que a tela é da obra atual e, com mais de uma, troca. */
function ObraSwitcher({ onPress }: { onPress?: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.top, { paddingTop: insets.top + space.sm }]}>
      <Pressable
        onPress={onPress}
        disabled={!onPress}
        accessibilityRole={onPress ? "button" : undefined}
        accessibilityHint={onPress ? "Troca de obra" : undefined}
        style={({ pressed }) => [styles.switcher, pressed && { backgroundColor: colors.surfacePressed }]}
      >
        <MapPinIcon size={24} color={colors.success} weight="fill" />
        <Text style={styles.switcherText} numberOfLines={1}>
          Você está na obra
        </Text>
        {onPress ? <CaretDownIcon size={22} color={colors.primary} weight="bold" /> : null}
      </Pressable>
      <BellButton />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  top: { flexDirection: "row", gap: 10, paddingHorizontal: space.screen, paddingBottom: space.md },
  switcher: {
    flex: 1,
    minWidth: 0,
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: space.lg,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
  },
  switcherText: { ...type.bodyStrong, flex: 1, color: colors.text },
  hero: { minHeight: 232, justifyContent: "flex-end", gap: 10, padding: 20 },
  heroText: { gap: 2, paddingBottom: space.xs },
  name: { fontSize: 32, lineHeight: 39, fontFamily: fonts.heavy, letterSpacing: -0.5, color: colors.onDeep },
  address: { fontSize: 18, lineHeight: 24, fontFamily: fonts.bold, color: colors.onDeepSoft },
  count: { fontSize: 18, lineHeight: 23, fontFamily: fonts.heavy, color: colors.onDeep },
  pair: { flexDirection: "row", gap: space.md },
});
