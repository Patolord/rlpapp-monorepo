import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useCallback } from "react";

import { MAX_PDF_BYTES, isPdfFile, uploadPdf } from "@/lib/project-documents";

/**
 * Sobe o PDF da OC para o storage e anexa à OC (substitui o anterior, que o
 * backend apaga). Recusa arquivo que não é PDF antes de enviar.
 */
export function useUploadPurchaseOrderPdf() {
  const generateUploadUrl = useMutation(api.purchaseOrders.generatePdfUploadUrl);
  const setPdf = useMutation(api.purchaseOrders.setPdf);
  return useCallback(
    async (purchaseOrderId: Id<"purchaseOrders">, file: File) => {
      if (!isPdfFile(file)) throw new Error("Escolha um arquivo PDF");
      if (file.size > MAX_PDF_BYTES) throw new Error("O PDF passa de 50 MB");
      const storageId = await uploadPdf(() => generateUploadUrl({}), file);
      await setPdf({ purchaseOrderId, storageId });
    },
    [generateUploadUrl, setPdf]
  );
}
