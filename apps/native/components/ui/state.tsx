import React from "react";
import { ActivityIndicator, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { themedStyles, useTheme } from "@/lib/look";
import { space, type Tone } from "@/lib/theme";

import { AppButton } from "./app-button";
import { Surface } from "./surface";

// ---------------------------------------------------------------------------
// EmptyState: icon in a soft circle, title, description, optional action.
// ---------------------------------------------------------------------------
export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  action,
  tone: t = "info",
  style,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  /** Ação livre (ex.: botão principal), no lugar de actionLabel/onAction. */
  action?: React.ReactNode;
  tone?: Tone;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, type, tone: toneColors } = useTheme();
  const styles = useStyles();
  const tc = toneColors[t];
  return (
    <Surface style={[styles.empty, style]}>
      {icon ? <View style={[styles.emptyIcon, { backgroundColor: tc.bg }]}>{icon}</View> : null}
      <Text style={[type.bodyStrong, styles.center, { color: colors.text }]} accessibilityRole="header">
        {title}
      </Text>
      {description ? (
        <Text style={[type.bodySm, styles.center, { color: colors.textSecondary }]}>{description}</Text>
      ) : null}
      {actionLabel && onAction ? (
        <AppButton label={actionLabel} onPress={onAction} variant="secondary" size="sm" style={{ marginTop: space.xs }} />
      ) : null}
      {action ? <View style={{ marginTop: space.xs, alignSelf: "stretch", alignItems: "center" }}>{action}</View> : null}
    </Surface>
  );
}

// ---------------------------------------------------------------------------
// LoadingState: centered spinner with optional message.
// ---------------------------------------------------------------------------
export function LoadingState({
  message,
  label,
  style,
}: {
  message?: string;
  /** Mesmo que `message` (nome do pacote antigo). */
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, type } = useTheme();
  const styles = useStyles();
  const text = message ?? label;
  return (
    <View style={[styles.loading, style]}>
      <ActivityIndicator size="large" color={colors.primary} />
      {text ? <Text style={[type.bodySm, { color: colors.textSecondary }]}>{text}</Text> : null}
    </View>
  );
}

const useStyles = themedStyles(() => ({
  empty: {
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.xxl,
    paddingHorizontal: space.xl,
  },
  emptyIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  center: {
    textAlign: "center",
  },
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: space.md,
    padding: space.xxl,
  },
}));
