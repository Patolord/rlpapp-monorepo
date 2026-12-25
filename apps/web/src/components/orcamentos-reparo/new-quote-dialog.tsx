import { api } from "@rlpapp/backend/convex/_generated/api";
import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";

import { SiteField, useSiteChoice } from "@/components/locais/site-field";
import { CustomerPicker, type PickedCustomer } from "@/components/ordens-servico/customer-picker";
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
import { Textarea } from "@/components/ui/textarea";
import { getErrorMessage } from "@/lib/errors";

/** Orçamento de um pedido que chegou sem visita. */
export function NewQuoteDialog({ onClose }: { onClose: () => void }) {
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Novo orçamento de reparo</DialogTitle>
          <DialogDescription>
            Para o pedido que chegou por e-mail, WhatsApp ou telefone, sem visita antes.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="new-quote-customer">Cliente</Label>
          <CustomerPicker id="new-quote-customer" value={customer} onChange={setCustomer} />
        </div>
        {customer ? (
          <RequestForm key={customer._id} customer={customer} onClose={onClose} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function RequestForm({ customer, onClose }: { customer: PickedCustomer; onClose: () => void }) {
  const create = useMutation(api.repairQuotes.createForCustomer);
  const navigate = useNavigate();
  const choice = useSiteChoice(customer);
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleCreate() {
    setSaving(true);
    try {
      const quoteId = await create({
        customerId: customer._id,
        siteId: choice.siteId,
        address: choice.address,
        problem,
      });
      await navigate({ to: "/engenharia/orcamentos-reparo/$quoteId", params: { quoteId } });
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível abrir o orçamento"));
      setSaving(false);
    }
  }

  return (
    <>
      <SiteField id="new-quote-site" customer={customer} choice={choice} />
      <div className="space-y-2">
        <Label htmlFor="new-quote-address">Endereço</Label>
        <Input
          id="new-quote-address"
          value={choice.address}
          maxLength={200}
          onChange={(event) => choice.typeAddress(event.target.value)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="new-quote-problem">O que o cliente pediu (opcional)</Label>
        <Textarea
          id="new-quote-problem"
          rows={3}
          value={problem}
          onChange={(event) => setProblem(event.target.value)}
        />
      </div>
      <DialogFooter>
        <Button variant="outline" disabled={saving} onClick={onClose}>
          Cancelar
        </Button>
        <Button disabled={saving || !choice.settled} onClick={() => void handleCreate()}>
          Abrir orçamento
        </Button>
      </DialogFooter>
    </>
  );
}
