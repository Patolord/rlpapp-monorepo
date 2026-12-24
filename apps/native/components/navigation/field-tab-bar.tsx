import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { FieldIcon } from "@/components/campo/field-ui";
import { isHidden, type HiddenAware, type TabBarProps } from "@/components/navigation/top-tab-bar";
import { colors, fonts, space } from "@/lib/field-theme";
import { solidWeight } from "@/lib/icons";

/** Barra das áreas do técnico: uma pílula branca, com a aba atual em azul cheio. */
export function FieldTabBar({
  state,
  descriptors,
  navigation,
  icons,
}: TabBarProps & { /** Ícone de cada rota com aba. */ icons: Readonly<Record<string, FieldIcon>> }) {
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, space.md) }]}>
      <View style={styles.bar} accessibilityRole="tablist">
        {state.routes.map((route, index) => {
          const { options } = descriptors[route.key];
          const Icon = icons[route.name];
          if (!Icon || isHidden(options as HiddenAware)) return null;
          const focused = state.index === index;
          const label = typeof options.tabBarLabel === "string" ? options.tabBarLabel : (options.title ?? route.name);
          const color = focused ? colors.onPrimary : colors.textSecondary;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={label}
              onPress={() => {
                const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
                if (!focused && !event.defaultPrevented) navigation.navigate(route.name, route.params);
              }}
              style={[styles.tab, focused && styles.tabActive]}
            >
              <Icon size={24} color={color} weight={focused ? solidWeight(Icon) : "regular"} />
              <Text style={[styles.label, { color }]} numberOfLines={1} maxFontSizeMultiplier={1.1}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: space.xs, paddingHorizontal: space.md, backgroundColor: colors.bg },
  bar: { flexDirection: "row", height: 70, padding: 6, borderRadius: 35, backgroundColor: colors.surface },
  tab: { flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center", gap: 3, borderRadius: 29 },
  tabActive: { backgroundColor: colors.primary },
  label: { fontSize: 13, lineHeight: 16, fontFamily: fonts.bold },
});
