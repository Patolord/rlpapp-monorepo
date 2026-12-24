import { can } from "@rlpapp/shared/auth/permissions";
import Constants from "expo-constants";
import { useRouter, type Href } from "expo-router";
import {
  Bell,
  Building2,
  ChevronRight,
  ClipboardList,
  ExternalLink,
  HelpCircle,
  LogOut,
  Package,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  Users,
  Warehouse,
  Wrench,
} from "lucide-react-native";
import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { initials } from "@/components/campo/person-avatar";
import { useSignOut } from "@/components/mais/use-sign-out";
import { AppButton, ScreenHeader, Surface, screenStyles } from "@/components/ui";
import { LINKS, openUrl } from "@/lib/links";
import { hasBell } from "@/lib/notifications";
import { PROFILE_LABEL, type CurrentUser, type Profile } from "@/lib/profile";
import { areaPath, consultsPurchasing, otherAreas, type OfficeArea } from "@/lib/screen-access";
import { colors, space, type } from "@/lib/theme";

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

export const AREA_ROWS: Record<OfficeArea, AreaRow> = {
  obras: { title: "Obras", subtitle: "Todas as obras, com o que você pode ver", icon: Building2 },
  engenharia: { title: "Engenharia", subtitle: "Equipamentos, contratos e cadastros", icon: ClipboardList },
  compras: { title: "Compras", subtitle: "Materiais, fornecedores, preços e revisão", icon: ShoppingCart },
  estoque: { title: "Estoque", subtitle: "Movimentações e pedidos de material", icon: Warehouse },
  rh: { title: "Recursos Humanos", subtitle: "Funcionários, folha e ponto da equipe", icon: Users },
};

export const PURCHASING_CONSULT: AreaRow = {
  title: "Materiais e preços",
  subtitle: "Materiais, fornecedores e preços (consulta)",
  icon: Package,
};

/** Aba Mais do escritório (ficha S10) e Conta do cliente (L5). A do técnico é `FieldMais`. */
export function MaisScreen({ user, profile }: { user: CurrentUser; profile: Profile }) {
  const router = useRouter();
  const { askSignOut, dialog } = useSignOut(user);
  const ic = (Icon: typeof Bell, color: string = colors.text) => <Icon size={20} color={color} strokeWidth={2} />;

  // Áreas liberadas para a pessoa que não têm aba no perfil dela.
  const outras: Row[] = otherAreas(user, profile).map((area) => {
    const consult = area === "compras" && consultsPurchasing(user);
    const { title, subtitle, icon } = consult ? PURCHASING_CONSULT : AREA_ROWS[area];
    return { key: area, title, subtitle, icon: ic(icon), onPress: () => router.push(areaPath(user, area) as Href) };
  });

  // Quem é do escritório e também atende manutenção entra por aqui.
  if (can(user, "ordens.campo")) {
    outras.push({
      key: "os",
      title: "Ordens de serviço",
      subtitle: "Suas visitas, check-in e formulários",
      icon: ic(Wrench),
      onPress: () => router.push("/os" as Href),
    });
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
          </Text>
          {user.username ? <Text style={[type.caption, { color: colors.textSecondary }]}>@{user.username}</Text> : null}
        </View>
      </Surface>
      {outras.length ? <Group title="Outros acessos" rows={outras} /> : null}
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
      <AppButton label="Sair" variant="secondary" block icon={<LogOut size={18} color={colors.text} />} onPress={askSignOut} />
      {version ? <Text style={[type.caption, styles.version]}>RLP Engenharia · versão {version}</Text> : null}

      {dialog}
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
