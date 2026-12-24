import { LIVE_LOCATION_NOTICE } from "@rlpapp/shared/rh/liveLocation";
import { Text, View } from "react-native";

import { AppButton, Sheet } from "@/components/ui";
import { formatDateKey, toBrtDateKey } from "@/lib/brt-date";
import { useTheme } from "@/lib/look";
import { space } from "@/lib/theme";

/**
 * Aviso de localização em serviço (o texto é o de `LIVE_LOCATION_NOTICE`, o
 * mesmo que o RH vê no painel). Com `onAcknowledge`, a pessoa dá ciência;
 * sem ele, só relê o aviso.
 */
export function LocationNoticeSheet({
  open,
  onClose,
  acknowledgedAt,
  onAcknowledge,
  saving,
  error,
}: {
  open: boolean;
  onClose: () => void;
  /** Quando a pessoa deu ciência da versão atual. */
  acknowledgedAt: number | null;
  onAcknowledge?: () => void;
  saving?: boolean;
  /** O toast fica atrás do Sheet: o erro da ciência aparece aqui. */
  error?: string | null;
}) {
  const { colors, type } = useTheme();
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={LIVE_LOCATION_NOTICE.title}
      footer={
        onAcknowledge ? (
          <>
            {error ? <Text style={[type.bodySm, { color: colors.danger }]}>{error}</Text> : null}
            <AppButton
              label={LIVE_LOCATION_NOTICE.acknowledge}
              size="lg"
              block
              loading={saving}
              onPress={onAcknowledge}
            />
          </>
        ) : acknowledgedAt !== null ? (
          <Text style={[type.bodySm, { color: colors.textSecondary }]}>
            Você deu ciência deste aviso em {formatDateKey(toBrtDateKey(acknowledgedAt))}.
          </Text>
        ) : null
      }
    >
      <Text style={[type.body, { color: colors.text }]}>{LIVE_LOCATION_NOTICE.intro}</Text>
      {LIVE_LOCATION_NOTICE.items.map((item) => (
        <View key={item.title} style={{ gap: space.xs }}>
          <Text style={[type.bodyStrong, { color: colors.text }]}>{item.title}</Text>
          <Text style={[type.bodySm, { color: colors.text }]}>{item.text}</Text>
        </View>
      ))}
    </Sheet>
  );
}
