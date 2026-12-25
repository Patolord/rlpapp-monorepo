import { api } from "@rlpapp/backend/convex/_generated/api";
import { useMutation } from "convex/react";
import { Loader2 } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { CustomerRequestRow } from "@/lib/engenharia/customer-page";
import { runWithToast } from "@/lib/errors";

export function CloseRequestDialog({
  request,
  onClose,
}: {
  request: CustomerRequestRow;
  onClose: () => void;
}) {
  const closeWithReply = useMutation(api.customerLinks.closeWithReply);
  const [reply, setReply] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    setSaving(true);
    const ok = await runWithToast(
      () => closeWithReply({ requestId: request._id, reply }),
      "Pedido encerrado",
      "Não foi possível encerrar o pedido"
    );
    setSaving(false);
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Responder e encerrar</DialogTitle>
          <DialogDescription>
            A resposta aparece na página do cliente. Ele não recebe aviso: se precisar, fale também
            pelo WhatsApp.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSave();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="request-reply">Resposta para {request.contactName}</Label>
            <Textarea
              id="request-reply"
              rows={4}
              maxLength={500}
              value={reply}
              onChange={(event) => setReply(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Voltar
            </Button>
            <Button type="submit" disabled={saving || reply.trim() === ""}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              Encerrar pedido
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
