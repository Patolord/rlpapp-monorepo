import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useAction } from "convex/react";
import { FileDown } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { getErrorMessage } from "@/lib/errors";
import { downloadBlob } from "@/lib/project-documents";

/**
 * Baixa o comprovante da marcação (art. 79 da Portaria 671) em PDF assinado
 * (PAdES) pelo servidor. Sem o certificado configurado, baixa sem assinatura
 * e avisa.
 */
export function ReceiptPdfButton({ punchId, timeLabel }: { punchId: Id<"clockPunches">; timeLabel: string }) {
  const renderReceipt = useAction(api.timeClockSigning.receiptPdf);
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const { fileName, bytes, warning } = await renderReceipt({ punchId });
      downloadBlob(new Blob([bytes], { type: "application/pdf" }), fileName);
      if (warning) toast.warning(warning);
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível gerar o comprovante"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      variant="ghost"
      size="icon-xs"
      disabled={busy}
      aria-label={`Baixar o comprovante da marcação das ${timeLabel}`}
      title="Comprovante (PDF)"
      onClick={() => void download()}
    >
      <FileDown />
    </Button>
  );
}
