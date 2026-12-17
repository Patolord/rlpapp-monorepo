import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import {
  PUNCH_RECEIPT_TITLE,
  punchReceiptMissing,
  punchReceiptRows,
  punchReceiptText,
  type PunchReceiptData,
} from "@rlpapp/shared/rh/punchReceipt";
import { useQuery } from "convex/react";
import { Platform, Share, StyleSheet, Text, View } from "react-native";

import { AppButton, LoadingState, Sheet } from "@/components/ui";
import { colors, space, type } from "@/lib/theme";

/**
 * Comprovante de Registro de Ponto do Trabalhador (art. 79 da Portaria 671):
 * título e uma linha por campo, na ordem de `punchReceiptRows`, com o que
 * ainda falta para ele sair completo.
 */
export function ComprovanteRows({ data }: { data: PunchReceiptData }) {
  const missing = punchReceiptMissing(data);
  return (
    <View style={{ gap: space.sm }}>
      <Text style={[type.bodyStrong, { color: colors.text, textAlign: "center" }]}>{PUNCH_RECEIPT_TITLE}</Text>
      <View style={{ gap: space.xs }}>
        {punchReceiptRows(data).map((row) => (
          <View key={row.key} style={styles.row}>
            <Text style={[type.caption, { color: colors.textSecondary }]}>{row.label}</Text>
            <Text selectable style={row.key === "hash" ? styles.hash : [type.bodySm, { color: colors.text }]}>
              {row.value}
            </Text>
          </View>
        ))}
      </View>
      {missing.length > 0 ? (
        <Text style={[type.caption, { color: colors.warning }]}>{missing.join(". ")}.</Text>
      ) : null}
    </View>
  );
}

/** O comprovante de uma marcação já feita (Minhas marcações e marcações de hoje). */
export function ComprovanteSheet({
  punchId,
  onClose,
}: {
  punchId: Id<"clockPunches"> | null;
  onClose: () => void;
}) {
  const data = useQuery(api.timeClockPunch.myReceipt, punchId ? { punchId } : "skip");
  return (
    <Sheet
      open={punchId !== null}
      onClose={onClose}
      title="Comprovante"
      footer={
        data ? (
          <AppButton
            label="Compartilhar"
            variant="secondary"
            trailing={null}
            onPress={() => void Share.share({ message: punchReceiptText(data) })}
          />
        ) : undefined
      }
    >
      {data === undefined ? <LoadingState /> : <ComprovanteRows data={data} />}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { gap: 1 },
  hash: {
    ...type.caption,
    color: colors.textMuted,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
});
