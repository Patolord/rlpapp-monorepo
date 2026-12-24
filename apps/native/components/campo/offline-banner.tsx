import type { StyleProp, ViewStyle } from "react-native";

import { Banner } from "@/components/ui";
import { tone } from "@/lib/field-theme";
import { WifiSlashIcon } from "@/lib/icons";
import { useOnline } from "@/lib/use-online";

/** Aviso fixo quando o aparelho está sem conexão. */
export function OfflineBanner({ detail, style }: { detail?: string; style?: StyleProp<ViewStyle> }) {
  const online = useOnline();
  if (online) return null;
  return (
    <Banner
      tone="warning"
      icon={<WifiSlashIcon size={20} color={tone.warning.fg} weight="fill" />}
      title="Sem conexão"
      detail={detail}
      style={style}
    />
  );
}
