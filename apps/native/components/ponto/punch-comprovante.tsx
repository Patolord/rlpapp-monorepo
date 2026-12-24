import { api } from "@rlpapp/backend/convex/_generated/api";
import {
  PUNCH_RECEIPT_TITLE,
  punchReceiptMissing,
  punchReceiptRows,
  punchReceiptText,
  type PunchReceiptData,
} from "@upcraft/ponto/punchReceipt";
import { useAction, useQuery } from "convex/react";
import { useState } from "react";
import { Platform, Share, Text, View } from "react-native";

import { AppButton, LoadingState, Sheet, useToast } from "@/components/ui";
import { getErrorMessage } from "@/lib/errors";
import { themedStyles, useTheme } from "@/lib/look";
import { space } from "@/lib/theme";
import { sharePunchReceiptPdf } from "@/lib/time-sheet-pdf";

/**
 * Comprovante de Registro de Ponto do Trabalhador (art. 79 da Portaria 671):
 * título e uma linha por campo, na ordem de `punchReceiptRows`, com o que
 * ainda falta para ele sair completo.
 */
export function ComprovanteRows({ data }: { data: PunchReceiptData }) {
  const { colors, type } = useTheme();
  const styles = useStyles();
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

/**
 * O comprovante em PDF assinado (PAdES) pelo servidor, aberto no "Compartilhar"
 * do celular (art. 80: a pessoa extrai o comprovante). Sem o certificado
 * configurado, sai sem assinatura e o app avisa.
 */
export function ComprovantePdfButton({ punchId, block }: { punchId: string; block?: boolean }) {
  const toast = useToast();
  const renderReceipt = useAction(api.timeClockSigning.receiptPdf);
  const [busy, setBusy] = useState(false);

  async function share() {
    setBusy(true);
    try {
      const { fileName, bytes, warning } = await renderReceipt({ punchId });
      await sharePunchReceiptPdf(bytes, fileName);
      if (warning) toast.show(warning);
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível gerar o PDF do comprovante"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppButton
      label="Baixar PDF"
      variant="secondary"
      trailing={null}
      loading={busy}
      loadingLabel="Gerando PDF…"
      block={block}
      onPress={() => void share()}
    />
  );
}

/** O comprovante de uma marcação já feita (Minhas marcações e marcações de hoje). */
export function ComprovanteSheet({
  punchId,
  onClose,
}: {
  punchId: string | null;
  onClose: () => void;
}) {
  const styles = useStyles();
  const data = useQuery(api.timeClockPunch.myReceipt, punchId ? { punchId } : "skip");
  return (
    <Sheet
      open={punchId !== null}
      onClose={onClose}
      title="Comprovante"
      footer={
        data && punchId ? (
          <View style={styles.footer}>
            <View style={styles.footerButton}>
              <ComprovantePdfButton punchId={punchId} block />
            </View>
            <View style={styles.footerButton}>
              <AppButton
                label="Compartilhar texto"
                variant="ghost"
                trailing={null}
                block
                onPress={() => void Share.share({ message: punchReceiptText(data) })}
              />
            </View>
          </View>
        ) : undefined
      }
    >
      {data === undefined ? <LoadingState /> : <ComprovanteRows data={data} />}
    </Sheet>
  );
}

const useStyles = themedStyles(({ colors, type }) => ({
  row: { gap: 1 },
  footer: { flexDirection: "row", gap: space.sm },
  footerButton: { flex: 1 },
  hash: {
    ...type.caption,
    color: colors.textMuted,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
}));
