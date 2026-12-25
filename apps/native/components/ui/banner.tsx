import React from "react";
import { Pressable, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { themedStyles, useLook, useTheme } from "@/lib/look";
import { space, type Tone } from "@/lib/theme";

// ---------------------------------------------------------------------------
// Banner: situação da tela que continua (sem conexão, sincronização com erro,
// avisos desligados). Cartão branco com borda; o ícone leva a cor do status e o
// texto fica em preto e cinza (A2 §7). Ação opcional à direita.
// ---------------------------------------------------------------------------
export function Banner({
  icon,
  title,
  detail,
  tone: t = "warning",
  actionLabel,
  onAction,
  style,
}: {
  icon?: React.ReactNode;
  title: string;
  detail?: string;
  tone?: Tone;
  actionLabel?: string;
  onAction?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, type, tone: toneColors } = useTheme();
  const styles = useStyles();
  const tc = toneColors[t];
  // No campo a cor do aviso preenche o cartão, para ser vista de longe.
  const filled = useLook() === "field" ? { backgroundColor: tc.bg } : null;
  return (
    <View style={[styles.banner, filled, style]} accessibilityRole="summary">
      {icon ? <View style={styles.icon}>{icon}</View> : <View style={[styles.dot, { backgroundColor: tc.dot }]} />}
      <View style={styles.text}>
        <Text style={[type.label, styles.title]}>{title}</Text>
        {detail ? <Text style={[type.bodySm, { color: colors.textSecondary }]}>{detail}</Text> : null}
      </View>
      {actionLabel && onAction ? (
        <Pressable onPress={onAction} hitSlop={10} accessibilityRole="button">
          <Text style={[type.label, { color: colors.primary }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles(({ colors, radius, control, face, shadow }) => ({
  banner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.md,
    borderRadius: radius.md,
    borderWidth: control.outline,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    paddingVertical: 14,
    ...shadow.xs,
  },
  icon: { paddingTop: 1 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6 },
  text: { flex: 1, gap: 2, minWidth: 0 },
  title: { color: colors.text, ...face.strong },
}));
