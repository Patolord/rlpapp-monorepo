import { StyleSheet, Text, View } from "react-native";

import { colors, fonts } from "@/lib/field-theme";

/** Iniciais do primeiro e do segundo nome. */
export function initials(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

/** Pessoa da equipe pelas iniciais: o cadastro ainda não tem foto. */
export function PersonAvatar({ name, size = 64 }: { name: string; size?: number }) {
  return (
    <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2 }]}>
      <Text style={[styles.text, { fontSize: Math.round(size * 0.36) }]} maxFontSizeMultiplier={1}>
        {initials(name) || "?"}
      </Text>
    </View>
  );
}

/** Até três pessoas, uma por cima da outra. */
export function AvatarStack({ names }: { names: readonly string[] }) {
  return (
    <View style={styles.stack} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {names.slice(0, 3).map((name, index) => (
        <View key={`${index}:${name}`} style={[styles.ring, index > 0 && styles.overlap]}>
          <PersonAvatar name={name} size={50} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: "center", justifyContent: "center", backgroundColor: colors.primarySoft },
  text: { fontFamily: fonts.heavy, color: colors.primary },
  stack: { flexDirection: "row" },
  ring: { padding: 2, borderRadius: 27, backgroundColor: colors.surface },
  overlap: { marginLeft: -16 },
});
