import { useAuth } from "@clerk/expo";
import { api } from "@rlpapp/backend/convex/_generated/api";
import { useRouter, type Href } from "expo-router";
import { ArrowLeftRight, FileText, History, Package, QrCode, ScanLine, Users } from "lucide-react-native";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BigAction, BigRow, BigTile, StatusPill } from "@/components/campo/field-ui";
import { obraSubtitle, obraTitle } from "@/components/campo/obra";
import { lastStageLine } from "@/components/campo/obra-services";
import { OfflineBanner } from "@/components/campo/offline-banner";
import { PendingBanner } from "@/components/campo/pending-banner";
import { PontoButton } from "@/components/campo/ponto-button";
import { disciplineStatus } from "@/components/campo/service-status";
import type { MyObra } from "@/components/campo/use-my-obras";
import { BellButton } from "@/components/notifications/bell-button";
import { AppButton, ListRow, SectionTitle, Surface } from "@/components/ui";
import { colors, radius, space, type } from "@/lib/theme";
import { useCachedQuery } from "@/lib/use-cached-query";

const TILE_ICON = { size: 34, color: colors.primary, strokeWidth: 1.9 } as const;
/** Na tela inicial cabem os primeiros; o resto fica na aba Serviços. */
const SERVICES_SHOWN = 4;

/** Tela inicial da área de Obra: a obra em que a pessoa está, a equipe e os serviços. */
export function ObraHome({ obra, canChange }: { obra: MyObra; canChange: boolean }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { userId } = useAuth();
  const args = { projectId: obra._id };
  const team = useCachedQuery(userId ? `obra-equipe:${userId}:${obra._id}` : null, api.fieldServices.listTeam, args).data;
  const disciplines = useCachedQuery(
    userId ? `obra-servicos:${userId}:${obra._id}` : null,
    api.fieldServices.listDisciplines,
    args
  ).data;

  const go = (screen: string) => router.push(`/campo/obra/${obra._id}/${screen}` as Href);
  const services = disciplines?.filter((discipline) => discipline.fieldTeam);
  const client = obraSubtitle(obra);

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + space.md }]}>
        <View style={styles.headerTop}>
          <Text style={[type.bodySm, styles.muted]}>Você está na obra</Text>
          <BellButton tone="ghost" />
        </View>
        <Text style={[type.display, { color: colors.text }]} accessibilityRole="header" numberOfLines={2}>
          {obraTitle(obra)}
        </Text>
        {client || obra.address ? (
          <Text style={[type.bodySm, styles.muted]} numberOfLines={2}>
            {[client, obra.address].filter(Boolean).join(" · ")}
          </Text>
        ) : null}
        {obra.qrCount > 0 ? <Progress done={obra.registeredCount} total={obra.qrCount} /> : null}
        {canChange ? (
          <AppButton
            size="sm"
            variant="secondary"
            label="Trocar de obra"
            icon={<ArrowLeftRight size={18} color={colors.text} />}
            onPress={() => router.push("/campo/minhas-obras" as Href)}
            style={styles.change}
          />
        ) : null}
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <OfflineBanner detail="Mostrando o que está salvo no aparelho." />
        <PendingBanner onPress={() => router.push("/campo/pendentes" as Href)} />
        <PontoButton variant="primary" onPress={() => router.navigate("/campo/ponto" as Href)} />

        {team ? (
          <ListRow
            icon={<Users size={20} color={colors.primary} strokeWidth={2} />}
            title="Sua equipe"
            subtitle={teamLine(team.members)}
            onPress={() => go("equipe")}
          />
        ) : null}

        {services ? (
          <View style={styles.group}>
            <SectionTitle
              title="Serviços a executar"
              action={services.length > SERVICES_SHOWN ? "Ver todos" : undefined}
              onAction={() => router.navigate("/campo/servicos" as Href)}
              style={styles.section}
            />
            {services.length === 0 ? (
              <Surface>
                <Text style={[type.body, styles.muted]}>
                  A engenharia ainda não definiu os serviços da equipe nesta obra.
                </Text>
              </Surface>
            ) : (
              services.slice(0, SERVICES_SHOWN).map((service) => {
                const status = disciplineStatus(service.stageCount);
                return (
                  <BigRow
                    key={service._id}
                    title={service.name}
                    subtitle={lastStageLine(service.lastStage)}
                    trailing={<StatusPill label={status.label} tone={status.tone} />}
                    onPress={() => go(`disciplina/${service._id}`)}
                  />
                );
              })
            )}
          </View>
        ) : null}

        <BigAction
          size="md"
          variant="secondary"
          label="Escanear equipamento"
          icon={<ScanLine size={24} color={colors.text} strokeWidth={2.2} />}
          onPress={() => go("scanner")}
        />
        <View style={styles.gridRow}>
          <BigTile label="Projetos" icon={<FileText {...TILE_ICON} />} onPress={() => go("documentos")} />
          <BigTile label="Estoque" icon={<Package {...TILE_ICON} />} onPress={() => go("estoque")} />
        </View>
        <View style={styles.gridRow}>
          <BigTile label="Equipamentos" icon={<QrCode {...TILE_ICON} />} onPress={() => go("etiquetas")} />
          <BigTile label="Meus registros" icon={<History {...TILE_ICON} />} onPress={() => go("registros")} />
        </View>
      </ScrollView>
    </View>
  );
}

function teamLine(members: readonly { name: string; isMe: boolean }[]): string {
  const others = members.filter((member) => !member.isMe).map((member) => member.name.split(" ")[0]);
  if (others.length === 0) return "Só você, por enquanto";
  return members.length > others.length ? `${others.join(", ")} e você` : others.join(", ");
}

function Progress({ done, total }: { done: number; total: number }) {
  const percent = Math.round((done / total) * 100);
  return (
    <View style={styles.progress}>
      <View style={styles.track} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={[styles.fill, { width: `${percent}%` }]} />
      </View>
      <Text style={[type.bodySm, { color: colors.text }]}>
        {done} de {total} equipamentos registrados
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    gap: space.xs,
    paddingHorizontal: space.xl,
    paddingBottom: space.lg,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  muted: { color: colors.textSecondary },
  change: { alignSelf: "flex-start", marginTop: space.sm },
  progress: { gap: space.sm, paddingTop: space.sm },
  track: { height: 10, borderRadius: radius.pill, backgroundColor: colors.primarySoft, overflow: "hidden" },
  fill: { height: 10, borderRadius: radius.pill, backgroundColor: colors.primary },
  content: { padding: space.lg, paddingBottom: 48, gap: space.lg },
  group: { gap: space.sm },
  section: { paddingHorizontal: 2, paddingTop: 0, paddingBottom: 0 },
  gridRow: { flexDirection: "row", gap: space.md },
});
