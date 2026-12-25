import type { api } from "@rlpapp/backend/convex/_generated/api";
import { PUNCH_ROLE_LABEL } from "@upcraft/ponto/pontoDay";
import { PUNCH_FLAG_LABELS } from "@upcraft/ponto/punchFlags";
import type { FunctionReturnType } from "convex/server";
import { CheckCircle2 } from "lucide-react-native";
import { Modal, ScrollView, Text, View } from "react-native";

import { ComprovantePdfButton, ComprovanteRows } from "@/components/ponto/punch-comprovante";

import { AppButton } from "@/components/ui";
import { formatDateKey } from "@/lib/brt-date";
import { themedStyles, useTheme } from "@/lib/look";
import { space } from "@/lib/theme";

export type Receipt = FunctionReturnType<typeof api.timeClockPunch.register>;

export const GEOFENCE_LABEL = {
  inside: "Dentro da obra",
  outside: "Fora da obra",
  not_controlled: "Sem cerca",
} as const;

/**
 * "Ponto registrado": o que foi registrado e onde, e o Comprovante de Registro
 * de Ponto do Trabalhador (NSR, empregador, CPF, INPI, hash do AFD). Depois,
 * o mesmo comprovante fica em Minhas marcações.
 */
export function ReceiptModal({ receipt, onClose }: { receipt: Receipt | null; onClose: () => void }) {
  const { colors, type } = useTheme();
  const styles = useStyles();
  return (
    <Modal visible={receipt !== null} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.receipt}>
          <View style={styles.receiptIcon}>
            <CheckCircle2 size={34} color={colors.success} />
          </View>
          <Text style={[type.title, { color: colors.text, textAlign: "center" }]}>
            {receipt ? `${PUNCH_ROLE_LABEL[receipt.kind]} registrada` : "Ponto registrado"}
          </Text>
          {receipt ? (
            <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ gap: space.md }}>
              <View style={{ gap: space.xs, alignItems: "center" }}>
                <Text style={[type.bodyStrong, { color: colors.text }]}>{receipt.personName}</Text>
                <Text style={[type.body, { color: colors.text }]}>
                  {formatDateKey(receipt.date)} às {receipt.timeLabel}
                </Text>
                <Text style={[type.bodySm, { color: colors.textSecondary }]}>
                  {receipt.worksiteName
                    ? `${GEOFENCE_LABEL[receipt.geofenceStatus]} · ${receipt.worksiteName}`
                    : GEOFENCE_LABEL[receipt.geofenceStatus]}
                </Text>
                {receipt.duplicate ? (
                  <Text style={[type.caption, { color: colors.warning }]}>
                    Esta marcação já havia sido registrada.
                  </Text>
                ) : null}
                {receipt.flags.length > 0 ? (
                  <Text style={[type.caption, { color: colors.warning, textAlign: "center" }]}>
                    Registrada com alerta para o RH:{" "}
                    {receipt.flags.map((flag) => PUNCH_FLAG_LABELS[flag].toLowerCase()).join(", ")}.
                  </Text>
                ) : null}
                {receipt.missedNotSent > 0 ? (
                  <Text style={[type.caption, { color: colors.warning }]}>
                    {receipt.missedNotSent === 1
                      ? "O horário esquecido não foi enviado. Informe de novo em Minhas marcações."
                      : "Os horários esquecidos não foram enviados. Informe de novo em Minhas marcações."}
                  </Text>
                ) : null}
              </View>
              <ComprovanteRows data={receipt.comprovante} />
              <ComprovantePdfButton punchId={receipt.punchId} />
            </ScrollView>
          ) : null}
          <AppButton label="Ok" onPress={onClose} trailing={null} />
        </View>
      </View>
    </Modal>
  );
}

const useStyles = themedStyles(({ colors, radius }) => ({
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    alignItems: "center",
    justifyContent: "center",
    padding: space.xl,
  },
  receipt: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: space.xl,
    gap: space.lg,
    alignItems: "stretch",
  },
  receiptIcon: { alignItems: "center" },
}));
