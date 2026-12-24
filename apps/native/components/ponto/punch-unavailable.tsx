import { UserX, WifiOff } from "lucide-react-native";
import { StyleSheet, View } from "react-native";

import { EmptyState, LoadingState } from "@/components/ui";
import type { PunchContext } from "@/lib/punch-plan";
import { useTheme } from "@/lib/look";
import { space } from "@/lib/theme";

/** O que aparece no lugar da marcação: carregando, sem dados salvos ou sem liberação do RH. */
export function PunchUnavailable({ context, online }: { context: PunchContext | undefined; online: boolean }) {
  const { colors } = useTheme();
  if (context === undefined) {
    if (!online) {
      return (
        <View style={styles.centered}>
          <EmptyState
            icon={<WifiOff size={28} color={colors.warning} />}
            tone="warning"
            title="Sem conexão"
            description="A marcação precisa de internet na primeira vez. Abra esta tela com sinal uma vez e depois ela funciona sem."
          />
        </View>
      );
    }
    return <LoadingState message="Carregando…" />;
  }

  return (
    <View style={styles.centered}>
      <EmptyState
        icon={<UserX size={28} color={colors.warning} />}
        tone="warning"
        title="Ponto pelo app não liberado"
        description="Seu usuário não marca ponto pelo app. Peça ao RH para liberar a marcação de ponto para o seu usuário."
      />
    </View>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, justifyContent: "center", paddingHorizontal: space.screen },
});
