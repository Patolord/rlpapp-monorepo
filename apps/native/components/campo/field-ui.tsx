import type { IconProps } from "phosphor-react-native";
import React from "react";
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { Pill } from "@/components/ui";
import { colors, fonts, radius, space, tone as toneColors, type, type Tone } from "@/lib/field-theme";
import { CaretRightIcon, CheckCircleIcon, CircleIcon, PlayCircleIcon, solidWeight } from "@/lib/icons";

// ---------------------------------------------------------------------------
// Peças das áreas do técnico. Regra: alvo grande (≥ 60 px), uma ação principal
// por tela e a cor do bloco inteiro dizendo o estado. Quem usa está de pé, no
// sol, às vezes de luva, e não lê subtítulos.
// ---------------------------------------------------------------------------

export type FieldIcon = React.ComponentType<IconProps>;

type ActionVariant = "primary" | "soft" | "danger" | "onDeep" | "onDeepSoft";

const ACTION: Record<ActionVariant, { bg: string; pressed: string; fg: string }> = {
  primary: { bg: colors.primary, pressed: colors.primaryPressed, fg: colors.onPrimary },
  soft: { bg: colors.primarySoft, pressed: colors.surfacePressed, fg: colors.primary },
  danger: { bg: colors.dangerSoft, pressed: colors.dangerSoft, fg: colors.danger },
  // Sobre o bloco escuro.
  onDeep: { bg: colors.surface, pressed: colors.surfacePressed, fg: colors.primary },
  onDeepSoft: { bg: colors.deepRaised, pressed: colors.deep, fg: colors.onDeep },
};

/** Botão grande de ação. `hero` é o Escanear da obra e o Registrar do ponto. */
export function BigAction({
  label,
  icon: Icon,
  onPress,
  variant = "primary",
  size = "lg",
  disabled,
  style,
}: {
  label: string;
  icon?: FieldIcon;
  onPress?: () => void;
  variant?: ActionVariant;
  size?: "hero" | "lg" | "md";
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const palette = ACTION[variant];
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.action,
        ACTION_SIZE[size].box,
        { backgroundColor: pressed ? palette.pressed : palette.bg, opacity: disabled ? 0.5 : 1 },
        style,
      ]}
    >
      {Icon ? <Icon size={ACTION_SIZE[size].icon} color={palette.fg} weight={solidWeight(Icon)} /> : null}
      <Text style={[ACTION_SIZE[size].label, styles.actionLabel, { color: palette.fg }]}>{label}</Text>
    </Pressable>
  );
}

/** Ícone num quadrado arredondado, na cor do que ele representa. */
export function IconBox({
  icon: Icon,
  tone = "info",
  size = 54,
  solid,
  onSurface,
  weight = solidWeight(Icon),
}: {
  icon: FieldIcon;
  tone?: Tone;
  size?: number;
  weight?: IconProps["weight"];
  /** Fundo azul cheio, para o que está em andamento. */
  solid?: boolean;
  /** Fundo branco, para usar sobre um bloco colorido. */
  onSurface?: boolean;
}) {
  const { bg, fg } = toneColors[tone];
  return (
    <View
      style={[
        styles.iconBox,
        { width: size, height: size, borderRadius: Math.round(size / 3) },
        { backgroundColor: solid ? colors.primary : onSurface ? colors.surface : bg },
      ]}
    >
      <Icon size={Math.round(size * 0.54)} color={solid ? colors.onPrimary : fg} weight={weight} />
    </View>
  );
}

/** Bloco da grade da obra: ícone grande e uma palavra. */
export function BigTile({
  label,
  icon,
  tone,
  badge,
  art,
  onPress,
}: {
  label: string;
  icon: FieldIcon;
  tone?: Tone;
  /** O que pede atenção, em uma ou duas palavras (ex.: "2 zerados"). */
  badge?: string | null;
  /** Substitui o ícone (ex.: as iniciais da equipe). */
  art?: React.ReactNode;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}, ${badge}` : label}
      style={({ pressed }) => [styles.tile, pressed && { backgroundColor: colors.surfacePressed }]}
    >
      <View style={styles.tileTop}>
        {art ?? <IconBox icon={icon} tone={tone} />}
        {badge ? (
          <View style={styles.tileBadge}>
            <Text style={styles.tileBadgeText} numberOfLines={1}>
              {badge}
            </Text>
          </View>
        ) : null}
      </View>
      <Text style={styles.tileLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Estado do bloco inteiro: por fazer, em andamento, feito ou atrasado. */
export type RowState = "plain" | "active" | "done" | "late";

const ROW: Record<RowState, { bg: string; pressed: string; fg: string; accent: string; sub: string; icon: string }> = {
  plain: {
    bg: colors.surface,
    pressed: colors.surfacePressed,
    fg: colors.text,
    accent: colors.primary,
    sub: colors.textSecondary,
    icon: colors.icon,
  },
  active: {
    bg: colors.primary,
    pressed: colors.primaryPressed,
    fg: colors.onPrimary,
    accent: colors.onPrimary,
    sub: colors.onDeepSoft,
    icon: colors.onPrimary,
  },
  done: {
    bg: colors.successSoft,
    pressed: colors.successSoft,
    fg: colors.success,
    accent: colors.success,
    sub: colors.success,
    icon: colors.success,
  },
  late: {
    bg: colors.dangerSoft,
    pressed: colors.dangerSoft,
    fg: colors.danger,
    accent: colors.danger,
    sub: colors.danger,
    icon: colors.danger,
  },
};

/** Linha de lista grande: hora ou ícone, título e, no máximo, uma linha de apoio. */
export function BigRow({
  title,
  subtitle,
  subtitleTone,
  when,
  leading,
  trailing,
  onPress,
  state = "plain",
  tall,
  style,
}: {
  title: string;
  subtitle?: string | null;
  /** Cor do estado na linha de apoio ("Em andamento" em azul). */
  subtitleTone?: Tone;
  /** Hora ou dia curto, antes do título ("13:30", "Seg"). */
  when?: string | null;
  leading?: React.ReactNode;
  /** Substitui a seta (ex.: um StatusPill). */
  trailing?: React.ReactNode;
  onPress?: () => void;
  state?: RowState;
  /** Linha alta, das listas curtas que ocupam a tela (serviços, equipe). */
  tall?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const palette = ROW[state];
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      style={({ pressed }) => [
        styles.row,
        tall && styles.rowTall,
        { backgroundColor: pressed ? palette.pressed : palette.bg },
        style,
      ]}
    >
      {leading}
      {when ? <Text style={[styles.rowWhen, { color: palette.accent }]}>{when}</Text> : null}
      <View style={styles.rowText}>
        <Text style={[tall ? type.subtitle : styles.rowTitle, { color: palette.fg }]} numberOfLines={2}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={[type.bodySm, { color: subtitleTone ? toneColors[subtitleTone].fg : palette.sub }]} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing ??
        (state === "done" ? (
          <CheckCircleIcon size={28} color={palette.icon} weight="fill" />
        ) : onPress ? (
          <CaretRightIcon size={22} color={palette.icon} weight="bold" />
        ) : null)}
    </Pressable>
  );
}

/** Bolinha de andamento: vazia, em andamento ou com o visto. */
export function StepMark({ state, size = 32, color }: { state: "todo" | "doing" | "done"; size?: number; color?: string }) {
  if (state === "done") return <CheckCircleIcon size={size} color={color ?? colors.success} weight="fill" />;
  if (state === "doing") return <PlayCircleIcon size={size} color={color ?? colors.primary} weight="fill" />;
  return <CircleIcon size={size} color={color ?? colors.idle} weight="bold" />;
}

/** Status em lista de campo: a pílula cheia, na cor do status. */
export function StatusPill({ label, tone }: { label: string; tone: Tone }) {
  return <Pill label={label} tone={tone} />;
}

/** Bloco azul-marinho do que importa agora: a próxima visita, o avanço. */
export function DeepCard({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.deep, style]}>{children}</View>;
}

/** Barra de avanço sobre o bloco escuro. */
export function DeepProgress({ done, total, height = 14 }: { done: number; total: number; height?: number }) {
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <View
      style={[styles.track, { height }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[styles.fill, { height, width: `${percent}%` }]} />
    </View>
  );
}

/** Título de um grupo da lista ("Hoje", "Atrasadas"), na cor do estado dele. */
export function GroupTitle({ title, tone }: { title: string; tone?: Tone }) {
  return (
    <Text style={[type.eyebrow, { color: tone ? toneColors[tone].fg : colors.text }]} accessibilityRole="header">
      {title}
    </Text>
  );
}

/** Ação presa no pé da tela, sempre à mão enquanto a lista rola. */
export function FootBar({ children }: { children: React.ReactNode }) {
  return <View style={styles.foot}>{children}</View>;
}

const ACTION_SIZE = {
  hero: { box: { minHeight: 112, borderRadius: radius.lg }, icon: 32, label: { fontSize: 25, lineHeight: 31 } },
  lg: { box: { minHeight: 76, borderRadius: radius.md }, icon: 28, label: { fontSize: 22, lineHeight: 28 } },
  md: { box: { minHeight: 64, borderRadius: radius.md }, icon: 24, label: { fontSize: 18, lineHeight: 23 } },
} as const;

const styles = StyleSheet.create({
  action: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  actionLabel: { flexShrink: 1, fontFamily: fonts.heavy, textAlign: "center" },
  iconBox: { alignItems: "center", justifyContent: "center" },
  tile: {
    flex: 1,
    minWidth: 0,
    minHeight: 134,
    justifyContent: "space-between",
    gap: space.md,
    padding: space.lg,
    borderRadius: 24,
    backgroundColor: colors.surface,
  },
  tileTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: space.sm },
  // Vai até perto da borda: "Equipamentos" cabe inteiro num celular comum.
  tileLabel: { ...type.subtitle, fontSize: 19, marginRight: -10, color: colors.text },
  tileBadge: { flexShrink: 1, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: colors.primary },
  tileBadgeText: { fontSize: 15, lineHeight: 19, fontFamily: fonts.heavy, color: colors.onPrimary },
  row: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.md,
  },
  rowTall: { minHeight: 104, paddingLeft: space.md },
  rowWhen: { minWidth: 66, fontSize: 21, lineHeight: 26, fontFamily: fonts.heavy, fontVariant: ["tabular-nums"] },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  rowTitle: { fontSize: 19, lineHeight: 24, fontFamily: fonts.heavy },
  deep: { gap: space.lg, padding: 18, borderRadius: radius.lg, backgroundColor: colors.deep },
  track: { alignSelf: "stretch", borderRadius: radius.pill, backgroundColor: colors.onDeepTrack, overflow: "hidden" },
  fill: { borderRadius: radius.pill, backgroundColor: colors.onDeep },
  foot: { gap: space.sm, paddingHorizontal: space.screen, paddingTop: space.sm, paddingBottom: space.xs, backgroundColor: colors.bg },
});
