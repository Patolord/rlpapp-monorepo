import { Text } from "react-native";

import { formatDateKey, toBrtDateKey, toBrtTimeLabel } from "@/lib/brt-date";
import type { ServerClockState } from "@/lib/server-clock";
import { useTheme } from "@/lib/look";

/**
 * Abaixo do relógio da tela de marcação: diz se a hora mostrada foi conferida
 * com o servidor nesta abertura do app. A marcação nunca depende disso.
 */
export function ServerClockCaption({ state }: { state: ServerClockState }) {
  const { colors, type } = useTheme();
  if (state.confirmed) {
    return (
      <Text style={[type.caption, { color: colors.textMuted }]}>Conferido com o servidor</Text>
    );
  }
  if (state.offsetMs !== null && state.measuredAt !== null) {
    const checkedAt = state.measuredAt + state.offsetMs;
    return (
      <Text style={[type.caption, { color: colors.warning, textAlign: "center" }]}>
        Sem conferência com o servidor desde que o app abriu. Relógio do celular ajustado pela
        conferência de {formatDateKey(toBrtDateKey(checkedAt))} às {toBrtTimeLabel(checkedAt)}.
      </Text>
    );
  }
  return (
    <Text style={[type.caption, { color: colors.warning, textAlign: "center" }]}>
      Relógio do celular, ainda não conferido com o servidor.
    </Text>
  );
}
