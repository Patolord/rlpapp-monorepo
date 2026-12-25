import { Pressable, StyleSheet, Text, View } from "react-native";

import { StepMark } from "@/components/campo/field-ui";
import { SERVICE_STATUS, type ServiceStatus } from "@/components/campo/service-status";
import { colors, fonts, radius, space, type } from "@/lib/field-theme";

const LOOK = {
  todo: { bg: colors.surface, fg: colors.text, status: colors.textSecondary, mark: colors.idle, step: "todo" },
  waiting: { bg: colors.primary, fg: colors.onPrimary, status: colors.onPrimary, mark: colors.onPrimary, step: "doing" },
  concluded: { bg: colors.successSoft, fg: colors.success, status: colors.success, mark: colors.success, step: "done" },
} as const;

/** Até aqui o local é um andar ou número ("7º", "302") e vai em letra gigante, ao lado da situação. */
const SHORT_LOCATION = 4;

/** Um local do serviço: a cor do bloco inteiro diz se está por fazer, em andamento ou concluído. */
export function LocationRow({
  location,
  status,
  pendingNote,
  onPress,
}: {
  location: string;
  status: ServiceStatus;
  pendingNote: string | null;
  onPress: () => void;
}) {
  const look = LOOK[status];
  const short = location.length <= SHORT_LOCATION;
  const { label } = SERVICE_STATUS[status];
  const note = status === "waiting" && pendingNote ? `Falta: ${pendingNote}` : null;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[location, label, note].filter(Boolean).join(". ")}
      style={({ pressed }) => [styles.row, { backgroundColor: look.bg }, pressed && { opacity: 0.85 }]}
    >
      {short ? <Text style={[styles.big, { color: look.fg }]}>{location}</Text> : null}
      <View style={styles.text}>
        {short ? null : <Text style={[type.title, { color: look.fg }]}>{location}</Text>}
        <Text style={[short ? styles.status : styles.statusBelow, { color: look.status }]}>{label}</Text>
        {note ? (
          <Text style={[type.bodySm, { color: look.status }]} numberOfLines={2}>
            {note}
          </Text>
        ) : null}
      </View>
      <StepMark state={look.step} size={38} color={look.mark} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 112,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: 20,
    paddingVertical: space.lg,
    borderRadius: radius.md,
  },
  big: { minWidth: 78, fontSize: 46, lineHeight: 56, fontFamily: fonts.heavy, letterSpacing: -1 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  status: { fontSize: 21, lineHeight: 27, fontFamily: fonts.heavy },
  statusBelow: { fontSize: 18, lineHeight: 24, fontFamily: fonts.heavy },
});
