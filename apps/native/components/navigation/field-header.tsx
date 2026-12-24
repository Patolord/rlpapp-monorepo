import type { Stack } from "expo-router";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { IconButton } from "@/components/ui";
import { colors, space, type } from "@/lib/field-theme";
import { ArrowLeftIcon } from "@/lib/icons";
import { FieldLook } from "@/lib/look";

// ---------------------------------------------------------------------------
// Topo das telas do técnico: título grande direto no fundo e botões num
// quadrado branco, do tamanho da mão. Serve às pilhas (`fieldStackOptions`), às
// abas (`fieldTabHeader`) e às telas que montam o próprio topo.
// ---------------------------------------------------------------------------

export function BackButton({ onPress }: { onPress: () => void }) {
  return <IconButton label="Voltar" icon={<ArrowLeftIcon size={26} color={colors.text} weight="bold" />} onPress={onPress} />;
}

export function FieldHeader({
  title,
  left,
  right,
}: {
  title: string;
  left?: React.ReactNode;
  right?: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    // O topo é desenhado pela pilha, fora do `FieldLook` da tela.
    <FieldLook>
      <View style={[styles.wrap, { paddingTop: insets.top + space.sm }]}>
        {left}
        <Text style={[left ? type.title : type.display, styles.title]} numberOfLines={2} accessibilityRole="header">
          {title}
        </Text>
        {right}
      </View>
    </FieldLook>
  );
}

type StackOptions = Exclude<React.ComponentProps<typeof Stack>["screenOptions"], ((...args: never[]) => unknown) | undefined>;

/** Opções de uma pilha do técnico: o topo grande e o fundo da área. */
export const fieldStackOptions: StackOptions = {
  headerShown: true,
  header: ({ options, route, navigation, back }) => {
    const slot = { canGoBack: back !== undefined };
    const left = options.headerLeft
      ? options.headerLeft(slot)
      : back
        ? <BackButton onPress={() => navigation.goBack()} />
        : undefined;
    return <FieldHeader title={options.title ?? route.name} left={left} right={options.headerRight?.(slot)} />;
  },
  contentStyle: { backgroundColor: colors.bg },
};

/** O mesmo topo numa aba. */
export function fieldTabHeader({
  options,
  route,
}: {
  options: {
    title?: string;
    headerLeft?: (props: { canGoBack: boolean }) => React.ReactNode;
    headerRight?: (props: { canGoBack: boolean }) => React.ReactNode;
  };
  route: { name: string };
}) {
  const slot = { canGoBack: false };
  return (
    <FieldHeader title={options.title ?? route.name} left={options.headerLeft?.(slot)} right={options.headerRight?.(slot)} />
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: 54,
    paddingHorizontal: space.screen,
    paddingBottom: space.md,
    backgroundColor: colors.bg,
  },
  title: { flex: 1, minWidth: 0, minHeight: 52, textAlignVertical: "center", paddingTop: 10, color: colors.text },
});
