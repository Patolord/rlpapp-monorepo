import AsyncStorage from "@react-native-async-storage/async-storage";
import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import type { ScreenKey } from "@rlpapp/shared/auth/screens";
import { useQuery } from "convex/react";
import { Slot, useLocalSearchParams, useRouter, useSegments, type Href } from "expo-router";
import {
  ArrowLeft,
  Bot,
  Building2,
  Calculator,
  FileText,
  FolderOpen,
  LayoutGrid,
  QrCode,
  Ruler,
  Warehouse,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { useEffect, useRef } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EmptyState, IconButton } from "@/components/ui";
import { useProfile } from "@/lib/profile";
import { opensScreen } from "@/lib/screen-access";
import { colors, radius, space, type } from "@/lib/theme";

type Segment = "index" | "predio" | "orcamento" | "contratos" | "medicoes" | "estoque" | "documentos" | "qr-codes" | "assistente";

const TABS: Record<Segment, { label: string; icon: LucideIcon }> = {
  index: { label: "Visão geral", icon: LayoutGrid },
  predio: { label: "Prédio", icon: Building2 },
  orcamento: { label: "Orçamento", icon: Calculator },
  contratos: { label: "Contratos", icon: FileText },
  medicoes: { label: "Medições", icon: Ruler },
  estoque: { label: "Estoque", icon: Warehouse },
  documentos: { label: "Documentos", icon: FolderOpen },
  "qr-codes": { label: "QR e serviços", icon: QrCode },
  assistente: { label: "Assistente", icon: Bot },
};

const SEGMENT_SCREENS: Record<Segment, ScreenKey> = {
  index: "obra.hub",
  predio: "obra.predio",
  orcamento: "obra.orcamento",
  contratos: "obra.contratos",
  medicoes: "obra.medicoes",
  estoque: "obra.estoque",
  documentos: "obra.documentos",
  "qr-codes": "obra.qr",
  assistente: "obra.assistente",
};

const SEGMENTS = Object.keys(SEGMENT_SCREENS) as Segment[];

function resolveActiveSegment(segments: string[]): Segment {
  const last = segments[segments.length - 1];
  if (!last || last.startsWith("[")) return "index";
  return (last in TABS ? last : "index") as Segment;
}

const LAST_TAB_KEY = "rlp-obra-tab:";

export default function ProjectTabsLayout() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const segments = useSegments();
  const me = useProfile();
  const restored = useRef(false);

  // Só as abas que a pessoa abre (mapa de telas).
  const tabs = SEGMENTS.filter((segment) => opensScreen(me?.user, SEGMENT_SCREENS[segment]));
  const readsProject = opensScreen(me?.user, "obra.hub");
  const readsStock = opensScreen(me?.user, "obra.estoque");
  const active = resolveActiveSegment(segments);

  const overview = useQuery(api.projects.getOverview, readsProject ? { projectId: projectId as Id<"projects"> } : "skip");
  const options = useQuery(api.inventory.listProjects, readsStock && !readsProject ? {} : "skip");
  const name = readsProject ? overview?.name : options?.find((p) => p._id === projectId)?.name;
  const subtitle = readsProject ? overview?.customerName : null;

  function navigate(segment: Segment, remember = true) {
    const target = segment === "index" ? `/obra/${projectId}` : `/obra/${projectId}/${segment}`;
    router.replace(target as Href);
    if (remember) void AsyncStorage.setItem(LAST_TAB_KEY + projectId, segment).catch(() => undefined);
  }

  // Quem não lê a aba aberta vai para a primeira que lê; ao abrir a
  // obra pela visão geral, volta para a última aba usada nesta obra.
  useEffect(() => {
    if (!me || tabs.length === 0) return;
    if (!tabs.includes(active)) {
      navigate(tabs[0]!, false);
      return;
    }
    if (restored.current || active !== "index") {
      restored.current = true;
      return;
    }
    restored.current = true;
    void AsyncStorage.getItem(LAST_TAB_KEY + projectId).then((saved) => {
      if (saved && saved !== "index" && tabs.includes(saved as Segment)) navigate(saved as Segment, false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, active, projectId]);

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)");
  }

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.top}>
        <View style={styles.titleRow}>
          <IconButton label="Voltar" onPress={goBack} icon={<ArrowLeft size={20} color={colors.text} strokeWidth={2} />} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[type.heading, { color: colors.text }]} numberOfLines={1}>
              {name ?? "Obra"}
            </Text>
            {subtitle ? (
              <Text style={[type.bodySm, { color: colors.textSecondaryOnBg }]} numberOfLines={1}>
                {subtitle}
              </Text>
            ) : null}
          </View>
        </View>

        {tabs.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
            {tabs.map((segment) => {
              const tab = TABS[segment];
              const isActive = active === segment;
              const Icon = tab.icon;
              return (
                <Pressable
                  key={segment}
                  onPress={() => navigate(segment)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isActive }}
                  style={[styles.chip, isActive && styles.chipActive]}
                >
                  <Icon size={15} color={isActive ? colors.onPrimary : colors.icon} />
                  <Text style={[styles.chipText, isActive && { color: colors.onPrimary }]}>{tab.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
      </View>
      {/* A aba sem acesso não monta: as consultas dela seriam negadas. */}
      {tabs.includes(active) ? (
        <Slot />
      ) : me && tabs.length === 0 ? (
        <EmptyState title="Sem acesso a esta obra" description="Peça a um administrador para liberar o que você precisa ver." />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  top: { paddingBottom: space.md, borderBottomWidth: 1, borderBottomColor: colors.divider },
  titleRow: { flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.screen, paddingTop: space.lg },
  strip: { paddingHorizontal: space.screen, gap: space.sm, paddingTop: space.lg },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.controlBorder,
    backgroundColor: colors.surface,
  },
  chipActive: { borderColor: colors.primary, backgroundColor: colors.primary },
  chipText: { fontSize: 14, fontWeight: "600", color: colors.textSecondary },
});
