import { api } from "@rlpapp/backend/convex/_generated/api";
import { useQuery } from "convex/react";
import { useRouter, type Href } from "expo-router";
import { Bell } from "lucide-react-native";
import React from "react";
import { Text, View } from "react-native";

import { IconButton } from "@/components/ui";
import { BellIcon } from "@/lib/icons";
import { themedStyles, useLook, useTheme } from "@/lib/look";
import { badgeLabel } from "@/lib/notifications";

/** Sino do topo do Início (técnico: topo da tela inicial da área), com o número de não lidas. */
export function BellButton({ tone = "surface", color }: { tone?: "surface" | "ghost"; color?: string }) {
  const look = useLook();
  const { colors } = useTheme();
  const styles = useStyles();
  const router = useRouter();
  const unread = useQuery(api.notifications.unreadCount) ?? 0;
  const label = unread > 0 ? `Notificações, ${unread} não ${unread === 1 ? "lida" : "lidas"}` : "Notificações";
  return (
    <View>
      <IconButton
        tone={tone}
        label={label}
        icon={
          look === "field" ? (
            <BellIcon size={26} color={color ?? colors.text} weight="fill" />
          ) : (
            <Bell size={20} color={color ?? colors.text} strokeWidth={2} />
          )
        }
        onPress={() => router.push("/notificacoes" as Href)}
      />
      {unread > 0 ? (
        <View pointerEvents="none" style={styles.badge}>
          <Text style={styles.badgeText}>{badgeLabel(unread)}</Text>
        </View>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles(({ colors, face }) => ({
  badge: {
    position: "absolute",
    top: -4,
    right: -4,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: 10,
    backgroundColor: colors.destructive,
    borderWidth: 2,
    borderColor: colors.bg,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: "#FFFFFF", fontSize: 11, lineHeight: 13, ...face.badge },
}));
