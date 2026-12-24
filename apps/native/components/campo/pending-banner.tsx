import { useAuth } from "@clerk/expo";
import { Pressable, Text } from "react-native";

import { CaretRightIcon, CloudArrowUpIcon, WifiSlashIcon } from "@/lib/icons";
import { themedStyles, useTheme } from "@/lib/look";
import { space } from "@/lib/theme";
import { useOnline } from "@/lib/use-online";
import { usePendingCount } from "@/lib/use-pending-records";

/** Aviso de registros feitos sem internet ainda não enviados: uma linha só. */
export function PendingBanner({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { userId } = useAuth();
  const count = usePendingCount(userId);
  const online = useOnline();
  if (count === 0) return null;

  const Icon = online ? CloudArrowUpIcon : WifiSlashIcon;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityHint={online ? "Aguardando envio" : "Aguardando conexão"}
      style={({ pressed }) => [styles.banner, pressed && { opacity: 0.85 }]}
    >
      <Icon size={28} color={colors.warning} weight="fill" />
      <Text style={styles.text}>{count} para enviar</Text>
      <CaretRightIcon size={22} color={colors.warning} weight="bold" />
    </Pressable>
  );
}

const useStyles = themedStyles(({ colors, radius, face }) => ({
  banner: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    backgroundColor: colors.warningSoft,
  },
  text: { flex: 1, fontSize: 18, lineHeight: 24, ...face.badge, color: colors.text },
}));
