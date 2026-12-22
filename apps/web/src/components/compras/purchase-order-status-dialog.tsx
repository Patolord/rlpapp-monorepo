import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import {
  PURCHASE_ORDER_STATUS_LABELS,
  type PurchaseOrderStatus,
} from "@rlpapp/shared/compras/purchaseOrders";
import { useMutation } from "convex/react";
import { Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PurchaseOrderAction } from "@/lib/compras/purchase-order-actions";
import { eventDateFromInput } from "@/lib/compras/purchase-order-form";
import { getErrorMessage } from "@/lib/errors";
import { toDateInput } from "@/lib/quote-weeks";

/** O que cada passo pede além da confirmação. */
const STEP_FIELDS: Partial<
  Record<PurchaseOrderStatus, { dateLabel: string; personLabel: string; personHint: string }>
> = {
  authorized: {
    dateLabel: "Autorizada em",
    personLabel: "Autorizada por",
    personHint: "Em branco: você",
  },
  delivered: {
    dateLabel: "Entregue em",
    personLabel: "Recebida por",
    personHint: "Em branco: você",
  },
};

/**
 * Confirma a mudança de status de uma OC. Autorizar e registrar a entrega
 * aceitam data e responsável (em branco: agora e quem confirma); faturar pede
 * o número da nota fiscal quando a OC ainda não tem.
 */
export function PurchaseOrderStatusDialog({
  order,
  action,
  onOpenChange,
}: {
  order: {
    _id: Id<"purchaseOrders">;
    number: string;
    status: PurchaseOrderStatus;
    invoiceNumber: string | null;
  };
  action: PurchaseOrderAction | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={action !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {action ? (
          <StatusForm order={order} action={action} onDone={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function StatusForm({
  order,
  action,
  onDone,
}: {
  order: {
    _id: Id<"purchaseOrders">;
    number: string;
    status: PurchaseOrderStatus;
    invoiceNumber: string | null;
  };
  action: PurchaseOrderAction;
  onDone: () => void;
}) {
  const target = action.to;
  const setStatus = useMutation(api.purchaseOrders.setStatus);
  const [today] = useState(() => toDateInput(Date.now()));
  const [date, setDate] = useState(today);
  const [person, setPerson] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState(order.invoiceNumber ?? "");
  const [saving, setSaving] = useState(false);
  // Desfazer um passo não pede data nem responsável.
  const step = action.kind === "forward" ? STEP_FIELDS[target] : undefined;
  const asksInvoice = target === "invoiced" && action.kind === "forward";

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (asksInvoice && !invoiceNumber.trim()) {
      toast.error("Informe o número da nota fiscal");
      return;
    }
    setSaving(true);
    try {
      await setStatus({
        purchaseOrderId: order._id,
        status: target,
        at: step ? eventDateFromInput(date, today) : undefined,
        by: step && person.trim() ? person.trim() : undefined,
        invoiceNumber: asksInvoice ? invoiceNumber.trim() : undefined,
      });
      toast.success(`OC ${order.number}: ${PURCHASE_ORDER_STATUS_LABELS[target].toLowerCase()}`);
      onDone();
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao mudar o status da OC"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>
          {action.label} · OC {order.number}
        </DialogTitle>
        <DialogDescription>
          {PURCHASE_ORDER_STATUS_LABELS[order.status]} → {PURCHASE_ORDER_STATUS_LABELS[target]}
        </DialogDescription>
      </DialogHeader>

      {step ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="po-status-date">{step.dateLabel}</Label>
            <Input
              id="po-status-date"
              type="date"
              max={today}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="po-status-person">{step.personLabel}</Label>
            <Input
              id="po-status-person"
              placeholder={step.personHint}
              value={person}
              onChange={(e) => setPerson(e.target.value)}
            />
          </div>
        </div>
      ) : null}

      {asksInvoice ? (
        <div className="space-y-1.5">
          <Label htmlFor="po-status-invoice">Número da nota fiscal</Label>
          <Input
            id="po-status-invoice"
            required
            autoFocus
            value={invoiceNumber}
            onChange={(e) => setInvoiceNumber(e.target.value)}
          />
        </div>
      ) : null}

      {target === "cancelled" ? (
        <p className="text-sm text-muted-foreground">
          A OC cancelada sai do total comprado da obra e só volta como rascunho.
        </p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={saving}>
          Voltar
        </Button>
        <Button
          type="submit"
          variant={action.kind === "cancel" ? "destructive" : "default"}
          disabled={saving}
        >
          {saving ? <Loader2 className="animate-spin" /> : null}
          {action.label}
        </Button>
      </DialogFooter>
    </form>
  );
}
