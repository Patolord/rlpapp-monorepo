import { useClerk } from "@clerk/expo";
import { api } from "@rlpapp/backend/convex/_generated/api";
import { can } from "@rlpapp/shared/auth/permissions";
import { useMutation } from "convex/react";
import Constants from "expo-constants";
import { useRouter, type Href } from "expo-router";
import {
  Bell,
  ArrowLeftRight,
  Building2,
  ChevronRight,
  ClipboardList,
  CloudUpload,
  ExternalLink,
  HelpCircle,
  History,
  LogOut,
  Package,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  Users,
  Warehouse,
  Wrench,
} from "lucide-react-native";
import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { AppButton, ConfirmDialog, ScreenHeader, Surface, screenStyles } from "@/components/ui";
import { FIELD_AREA_LABEL, FIELD_AREA_PATH, type FieldArea } from "@/lib/field-area";
import { plural } from "@/lib/format";
import { LINKS, openUrl } from "@/lib/links";
import { endLocationSharingOnSignOut } from "@/lib/location-sharing";
import { hasBell } from "@/lib/notifications";
import { unregisterStoredToken } from "@/lib/push";
import { listPendingPunches } from "@/lib/punch-queue";
import { PROFILE_LABEL, type CurrentUser, type Profile } from "@/lib/profile";
import { areaPath, consultsPurchasing, otherAreas, type OfficeArea } from "@/lib/screen-access";
import { colors, space, type } from "@/lib/theme";
import { useFieldArea } from "@/lib/use-field-area";
import { usePendingCount } from "@/lib/use-pending-records";

type Row = { key: string; title: string; subtitle?: string; icon: React.ReactNode; onPress: () => void; external?: boolean; danger?: boolean };

function Group({ title, rows }: { title?: string; rows: Row[] }) {
  return (
    <View style={{ gap: 6 }}>
      {title ? <Text style={[type.eyebrow, styles.groupTitle]}>{title}</Text> : null}
      <Surface padded={false}>
        {rows.map((r, i) => (
          <Pressable
            key={r.key}
            onPress={r.onPress}
            accessibilityRole={r.external ? "link" : "button"}
            style={({ pressed }) => [styles.row, i > 0 && styles.rowBorder, pressed && { backgroundColor: colors.surfacePressed }]}
          >
            {r.icon}
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[type.body, { color: r.danger ? colors.destructive : colors.text, fontWeight: "500" }]}>{r.title}</Text>
              {r.subtitle ? <Text style={[type.bodySm, { color: colors.textSecondary }]}>{r.subtitle}</Text> : null}
            </View>
            {r.external ? <ExternalLink size={18} color={colors.icon} /> : r.danger ? null : <ChevronRight size={20} color={colors.icon} />}
          </Pressable>
        ))}
      </Surface>
    </View>
  );
}

type AreaRow = { title: string; subtitle: string; icon: typeof Bell };

const AREA_ROWS: Record<OfficeArea, AreaRow> = {
  obras: { title: "Obras", subtitle: "Todas as obras, com o que você pode ver", icon: Building2 },
  engenharia: { title: "Engenharia", subtitle: "Equipamentos, contratos e cadastros", icon: ClipboardList },
  compras: { title: "Compras", subtitle: "Materiais, fornecedores, preços e revisão", icon: ShoppingCart },
  estoque: { title: "Estoque", subtitle: "Movimentações e pedidos de material", icon: Warehouse },
  rh: { title: "Recursos Humanos", subtitle: "Funcionários, folha e ponto da equipe", icon: Users },
};

const PURCHASING_CONSULT: AreaRow = {
  title: "Materiais e preços",
  subtitle: "Materiais, fornecedores e preços (consulta)",
  icon: Package,
};

const FIELD_AREA_SUBTITLE: Record<FieldArea, string> = {
  manutencao: "Próximo cliente, rotina do dia e agenda",
  obra: "Sua obra, a equipe e os serviços",
};

function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}

/** Aba Mais (ficha S10) e Conta do cliente (L5). */
export function MaisScreen({ user, profile }: { user: CurrentUser; profile: Profile }) {
  const router = useRouter();
  const { signOut } = useClerk();
  const unregisterPush = useMutation(api.notifications.unregisterPushToken);
  const stopLocationSharing = useMutation(api.timeClockLocation.stop);
  const field = useFieldArea();
  const pendingRecords = usePendingCount(user.clerkId);
  const [confirm, setConfirm] = useState<null | { pending: number }>(null);
  const [leaving, setLeaving] = useState(false);
  const ic = (Icon: typeof Bell, color: string = colors.text) => <Icon size={20} color={color} strokeWidth={2} />;

  // Áreas liberadas para a pessoa que não têm aba no perfil dela.
  const outras: Row[] = otherAreas(user, profile).map((area) => {
    const consult = area === "compras" && consultsPurchasing(user);
    const { title, subtitle, icon } = consult ? PURCHASING_CONSULT : AREA_ROWS[area];
    return { key: area, title, subtitle, icon: ic(icon), onPress: () => router.push(areaPath(user, area) as Href) };
  });

  // O técnico tem a aba OS; quem é do escritório e também atende entra por aqui.
  if (profile !== "tecnico" && can(user, "ordens.campo")) {
    outras.push({
      key: "os",
      title: "Ordens de serviço",
      subtitle: "Suas visitas, check-in e formulários",
      icon: ic(Wrench),
      onPress: () => router.push("/os" as Href),
    });
  }

  // Quem atende manutenção e obra troca de área por aqui.
  const areas: Row[] =
    profile === "tecnico" && field
      ? field.areas
          .filter((area) => area !== field.area)
          .map((area) => ({
            key: area,
            title: `Ir para ${FIELD_AREA_LABEL[area]}`,
            subtitle: FIELD_AREA_SUBTITLE[area],
            icon: ic(ArrowLeftRight),
            onPress: () => {
              field.choose(area);
              router.navigate(FIELD_AREA_PATH[area] as Href);
            },
          }))
      : [];

  const outrasObras: Row = { key: "outras", title: "Outras obras", subtitle: "Obras em que você não está escalado", icon: ic(Building2), onPress: () => router.push("/campo/outras-obras" as Href) };
  const campo: Row[] =
    profile === "tecnico"
      ? [
          {
            key: "pendentes",
            title: "Pendentes de envio",
            subtitle: pendingRecords > 0 ? `${plural(pendingRecords, "registro")} neste aparelho` : "Nada na fila deste aparelho",
            icon: ic(CloudUpload),
            onPress: () => router.push("/campo/pendentes" as Href),
          },
          ...(field?.area === "obra" ? [outrasObras] : []),
          { key: "registros", title: "Meus registros", subtitle: "Instalações e manutenções enviadas", icon: ic(History), onPress: () => router.push("/campo/meus-registros" as Href) },
        ]
      : [];

  async function askSignOut() {
    const punches = await listPendingPunches(user.clerkId).catch(() => []);
    setConfirm({ pending: pendingRecords + punches.length });
  }

  async function doSignOut() {
    setLeaving(true);
    try {
      // Localização em serviço: para a leitura e apaga o token antes de sair.
      await endLocationSharingOnSignOut(stopLocationSharing);
      await unregisterStoredToken(unregisterPush);
      await signOut();
      router.replace("/");
    } finally {
      setLeaving(false);
      setConfirm(null);
    }
  }

  const version = Constants.expoConfig?.version;
  const name = user.name ?? user.username ?? "";

  return (
    <ScrollView contentContainerStyle={[screenStyles.content, { gap: space.lg }]}>
      <ScreenHeader title={profile === "cliente" ? "Sua conta" : "Mais"} large style={{ paddingHorizontal: 0 }} />
      <Surface style={styles.profile}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initials(name) || "?"}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[type.subtitle, { color: colors.text }]} numberOfLines={1}>
            {name}
          </Text>
          <Text style={[type.bodySm, { color: colors.textSecondary }]} numberOfLines={1}>
            {PROFILE_LABEL[profile]}
            {profile === "tecnico" && field ? ` · ${FIELD_AREA_LABEL[field.area]}` : ""}
          </Text>
          {user.username ? <Text style={[type.caption, { color: colors.textSecondary }]}>@{user.username}</Text> : null}
        </View>
      </Surface>
      {areas.length ? <Group title="Trocar de área" rows={areas} /> : null}
      {outras.length ? <Group title="Outros acessos" rows={outras} /> : null}
      {campo.length ? <Group title="Campo" rows={campo} /> : null}
      {hasBell(profile) ? (
        <Group
          title="Notificações"
          rows={[
            {
              key: "notificacoes",
              title: "Notificações",
              subtitle: "O que avisa no celular e horário silencioso",
              icon: ic(Bell),
              onPress: () => router.push("/notificacoes/preferencias" as Href),
            },
          ]}
        />
      ) : null}
      <Group
        title="Ajuda"
        rows={[
          { key: "suporte", title: "Suporte", subtitle: "Fale com a RLP Engenharia", icon: ic(HelpCircle), onPress: () => openUrl(LINKS.support), external: true },
          { key: "privacidade", title: "Política de privacidade", icon: ic(ShieldCheck), onPress: () => openUrl(LINKS.privacy), external: true },
        ]}
      />
      <Group
        title="Conta"
        rows={[{ key: "excluir", title: "Excluir conta", subtitle: "Pedido atendido em até 15 dias", icon: ic(Trash2, colors.destructive), onPress: () => openUrl(LINKS.deleteAccount), danger: true }]}
      />
      <AppButton label="Sair" variant="secondary" block icon={<LogOut size={18} color={colors.text} />} onPress={() => void askSignOut()} />
      {version ? <Text style={[type.caption, styles.version]}>RLP Engenharia · versão {version}</Text> : null}

      <ConfirmDialog
        open={confirm !== null}
        title={confirm && confirm.pending > 0 ? `Sair com ${confirm.pending} ${confirm.pending === 1 ? "item" : "itens"} na fila?` : "Sair da conta?"}
        description={
          confirm && confirm.pending > 0
            ? "Eles ainda não foram enviados. Se sair agora, ficam guardados neste aparelho e só vão quando você entrar de novo com internet."
            : "Você vai precisar entrar de novo com usuário e senha."
        }
        confirmLabel="Sair"
        destructive
        busy={leaving}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void doSignOut()}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  groupTitle: { color: colors.text, paddingHorizontal: 2 },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 56, paddingHorizontal: space.lg, paddingVertical: 12 },
  rowBorder: { borderTopWidth: 1, borderTopColor: colors.border },
  profile: { flexDirection: "row", alignItems: "center", gap: 14 },
  avatar: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.primarySoft, alignItems: "center", justifyContent: "center" },
  avatarText: { fontSize: 20, fontWeight: "600", color: colors.primary },
  version: { color: colors.textSecondaryOnBg, textAlign: "center" },
});
