import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useState } from "react";

import { SiteField, useSiteChoice } from "@/components/locais/site-field";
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
import { runWithToast } from "@/lib/errors";

import { CustomerPicker, type PickedCustomer } from "./customer-picker";

export function CancelServiceOrderDialog({
  orderId,
  onClose,
}: {
  orderId: Id<"serviceOrders">;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const cancel = useMutation(api.serviceOrders.cancel);

  async function handleCancel() {
    setSaving(true);
    const ok = await runWithToast(
      () => cancel({ orderId, reason }),
      "Ordem de serviço cancelada",
      "Não foi possível cancelar a ordem de serviço"
    );
    setSaving(false);
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cancelar esta OS?</DialogTitle>
          <DialogDescription>O técnico recebe um aviso com o motivo.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="os-cancel-reason">Motivo</Label>
          <Textarea
            id="os-cancel-reason"
            value={reason}
            maxLength={300}
            rows={3}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Voltar
          </Button>
          <Button
            variant="destructive"
            disabled={saving || !reason.trim()}
            onClick={() => void handleCancel()}
          >
            Cancelar OS
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LinkCustomerDialog({
  orderId,
  typedName,
  onClose,
}: {
  orderId: Id<"serviceOrders">;
  typedName: string;
  onClose: () => void;
}) {
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const place = useSiteChoice(customer);
  const [saving, setSaving] = useState(false);
  const link = useMutation(api.serviceOrders.linkToCustomer);

  async function handleLink() {
    if (!customer) return;
    setSaving(true);
    const ok = await runWithToast(
      () => link({ orderId, customerId: customer._id, siteId: place.siteId }),
      "Cliente vinculado",
      "Não foi possível vincular o cliente"
    );
    setSaving(false);
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Vincular ao cadastro</DialogTitle>
          <DialogDescription>
            O técnico abriu a OS com o cliente “{typedName}”. Escolha o cadastro dele.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="os-link-customer">Cliente</Label>
          <CustomerPicker id="os-link-customer" value={customer} onChange={setCustomer} />
        </div>
        {customer ? <SiteField id="os-link-site" customer={customer} choice={place} /> : null}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Voltar
          </Button>
          <Button disabled={saving || !customer || !place.settled} onClick={() => void handleLink()}>
            Vincular
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
