import { useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatCurrency, parseCurrencyToCents } from "@rlpapp/shared";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import {
  fromDateInput,
  toCurrencyInput,
  toDateInput,
} from "@/components/engenharia/medicoes/medicao-form-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { runWithToast } from "@/lib/errors";

export interface MedicaoBilling {
  _id: Id<"medicoes">;
  sequence: number;
  amountCents: number;
  invoiceNumber: string | null;
  invoiceIssuedAt: number | null;
  dueDate: number | null;
  receivedAt: number | null;
  receivedCents: number | null;
  retentionCents: number | null;
  directBillingCents: number | null;
}

/** Campo vazio limpa o valor; texto que não é dinheiro é erro do usuário. */
function parseOptionalCents(value: string): number | null | "invalid" {
  if (!value.trim()) return null;
  try {
    const cents = parseCurrencyToCents(value);
    return cents < 0 ? "invalid" : cents;
  } catch {
    return "invalid";
  }
}

/**
 * Nota fiscal, vencimento, retenção, faturamento direto e recebimento de uma
 * medição. Vale em qualquer status: a nota sai depois da aprovação.
 */
export function MedicaoBillingDialog({
  medicao,
  trigger,
}: {
  medicao: MedicaoBilling;
  trigger: ReactNode;
}) {
  const setBilling = useMutation(api.medicoes.setBilling);

  const [open, setOpen] = useState(false);
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceIssuedAt, setInvoiceIssuedAt] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [retention, setRetention] = useState("");
  const [directBilling, setDirectBilling] = useState("");
  const [receivedAt, setReceivedAt] = useState("");
  const [received, setReceived] = useState("");
  const [saving, setSaving] = useState(false);

  function reset() {
    setInvoiceNumber(medicao.invoiceNumber ?? "");
    setInvoiceIssuedAt(toDateInput(medicao.invoiceIssuedAt));
    setDueDate(toDateInput(medicao.dueDate));
    setRetention(toCurrencyInput(medicao.retentionCents));
    setDirectBilling(toCurrencyInput(medicao.directBillingCents));
    setReceivedAt(toDateInput(medicao.receivedAt));
    setReceived(toCurrencyInput(medicao.receivedCents));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const retentionCents = parseOptionalCents(retention);
    const directBillingCents = parseOptionalCents(directBilling);
    const receivedCents = parseOptionalCents(received);
    if (retentionCents === "invalid") {
      toast.error("Retenção inválida");
      return;
    }
    if (directBillingCents === "invalid") {
      toast.error("Faturamento direto inválido");
      return;
    }
    if (receivedCents === "invalid") {
      toast.error("Valor recebido inválido");
      return;
    }

    setSaving(true);
    const ok = await runWithToast(
      () =>
        setBilling({
          medicaoId: medicao._id,
          invoiceNumber: invoiceNumber.trim() || null,
          invoiceIssuedAt: fromDateInput(invoiceIssuedAt),
          dueDate: fromDateInput(dueDate),
          retentionCents,
          directBillingCents,
          receivedAt: fromDateInput(receivedAt),
          receivedCents,
        }),
      "Faturamento salvo",
      "Não foi possível salvar o faturamento"
    );
    setSaving(false);
    if (ok) setOpen(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) reset();
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Faturamento da medição nº {medicao.sequence}</DialogTitle>
          <DialogDescription>
            Valor medido: {formatCurrency(medicao.amountCents)}. Deixe em branco
            o que ainda não aconteceu.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5">
          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">Nota fiscal</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="billing-invoice-number">Número</Label>
                <Input
                  id="billing-invoice-number"
                  placeholder="15974"
                  maxLength={40}
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="billing-issued-at">Emissão</Label>
                <Input
                  id="billing-issued-at"
                  type="date"
                  value={invoiceIssuedAt}
                  onChange={(e) => setInvoiceIssuedAt(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="billing-due-date">Vencimento</Label>
                <Input
                  id="billing-due-date"
                  type="date"
                  min={invoiceIssuedAt || undefined}
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </div>
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">Descontos</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="billing-retention">Retenção (R$)</Label>
                <Input
                  id="billing-retention"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={retention}
                  onChange={(e) => setRetention(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="billing-direct">Faturamento direto (R$)</Label>
                <Input
                  id="billing-direct"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={directBilling}
                  onChange={(e) => setDirectBilling(e.target.value)}
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Faturamento direto é o material que o fornecedor fatura direto ao
              cliente e não entra na nota da RLP.
            </p>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">Recebimento</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="billing-received-at">Data</Label>
                <Input
                  id="billing-received-at"
                  type="date"
                  value={receivedAt}
                  onChange={(e) => setReceivedAt(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="billing-received">Valor recebido (R$)</Label>
                <Input
                  id="billing-received"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={received}
                  onChange={(e) => setReceived(e.target.value)}
                />
              </div>
            </div>
          </fieldset>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="animate-spin" />}
              Salvar faturamento
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
