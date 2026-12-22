import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { Loader2, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { PurchaseOrderPdfFields } from "@/components/compras/purchase-order-pdf-fields";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useUploadPurchaseOrderPdf } from "@/hooks/use-upload-purchase-order-pdf";
import { getErrorMessage } from "@/lib/errors";

type PdfOrder = {
  _id: Id<"purchaseOrders">;
  number: string;
  pdfUrl: string | null;
  pdfSharePointUrl: string | null;
};

/** Anexa, troca ou remove o PDF da OC (arquivo enviado e/ou link do SharePoint). */
export function PurchaseOrderPdfDialog({
  order,
  open,
  onOpenChange,
}: {
  order: PdfOrder;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>PDF da OC {order.number}</DialogTitle>
          <DialogDescription>
            Envie o arquivo para o app ou cole o link do PDF na pasta da obra no SharePoint.
          </DialogDescription>
        </DialogHeader>
        {open ? <PdfForm order={order} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function PdfForm({ order, onDone }: { order: PdfOrder; onDone: () => void }) {
  const setPdf = useMutation(api.purchaseOrders.setPdf);
  const uploadOrderPdf = useUploadPurchaseOrderPdf();
  const [file, setFile] = useState<File | null>(null);
  const [link, setLink] = useState(order.pdfSharePointUrl ?? "");
  const [saving, setSaving] = useState(false);

  const trimmedLink = link.trim();
  const linkChanged = trimmedLink !== (order.pdfSharePointUrl ?? "");

  async function run(action: () => Promise<unknown>, success: string) {
    setSaving(true);
    try {
      await action();
      toast.success(success);
      onDone();
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao salvar o PDF da OC"));
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!file && !linkChanged) {
      onDone();
      return;
    }
    if (trimmedLink && !/^https:\/\//i.test(trimmedLink)) {
      toast.error("O link do PDF tem que começar com https://");
      return;
    }
    void run(async () => {
      if (linkChanged) {
        await setPdf({ purchaseOrderId: order._id, sharePointUrl: trimmedLink || null });
      }
      if (file) await uploadOrderPdf(order._id, file);
    }, "PDF da OC salvo");
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <PurchaseOrderPdfFields
        idPrefix="po-pdf"
        file={file}
        onFileChange={setFile}
        sharePointUrl={link}
        onSharePointUrlChange={setLink}
        hasStoredPdf={Boolean(order.pdfUrl)}
      />
      {order.pdfUrl ? (
        <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
          <a href={order.pdfUrl} target="_blank" rel="noreferrer" className="hover:underline">
            PDF enviado ao app
          </a>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={saving}
            onClick={() =>
              void run(
                () => setPdf({ purchaseOrderId: order._id, storageId: null }),
                "PDF enviado removido"
              )
            }
          >
            <Trash2 />
            Remover
          </Button>
        </div>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={saving}>
          Cancelar
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? <Loader2 className="animate-spin" /> : null}
          Salvar PDF
        </Button>
      </DialogFooter>
    </form>
  );
}
