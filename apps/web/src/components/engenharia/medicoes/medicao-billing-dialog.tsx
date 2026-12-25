import { useRef, useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatCurrency, parseCurrencyToCents } from "@rlpapp/shared";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { toCurrencyInput } from "@/components/engenharia/medicoes/medicao-form-dialog";
import type { MedicaoStatus } from "@/components/engenharia/medicoes/medicao-status-badge";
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
import { useCan } from "@/hooks/use-can";
import { runWithToast } from "@/lib/errors";
import { civilDateFromInput, civilDateToInput } from "@/lib/civil-date";

export interface MedicaoBilling {
  _id: Id<"medicoes">;
  sequence: number;
  status: MedicaoStatus;
  amountCents: number;
  invoiceNumber: string | null;
  invoiceIssuedAt: number | null;
  dueDate: number | null;
  receivedAt: number | null;
  receivedCents: number | null;
  retentionCents: number | null;
  directBillingCents: number | null;
}

/** Os sete campos como o formulário os mostra (datas yyyy-mm-dd, dinheiro pt-BR). */
interface BillingForm {
  invoiceNumber: string;
  invoiceIssuedAt: string;
  dueDate: string;
  retention: string;
  directBilling: string;
  receivedAt: string;
  received: string;
}

function billingFormOf(medicao: MedicaoBilling): BillingForm {
  return {
    invoiceNumber: medicao.invoiceNumber ?? "",
    invoiceIssuedAt: civilDateToInput(medicao.invoiceIssuedAt),
    dueDate: civilDateToInput(medicao.dueDate),
    retention: toCurrencyInput(medicao.retentionCents),
    directBilling: toCurrencyInput(medicao.directBillingCents),
    receivedAt: civilDateToInput(medicao.receivedAt),
    received: toCurrencyInput(medicao.receivedCents),
  };
}

/** Dinheiro pt-BR do começo ao fim: "1234", "1.234,56", "R$ 12,80". */
const BRL_AMOUNT = /^(R\$\s*)?(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/;

/**
 * Campo vazio limpa o valor; texto que não é dinheiro por inteiro ("12-34",
 * "1.5") é erro do usuário, e não o número que der para ler no começo dele.
 */
export function parseOptionalCents(value: string): number | null | "invalid" {
  const text = value.trim();
  if (!text) return null;
  return BRL_AMOUNT.test(text) ? parseCurrencyToCents(text) : "invalid";
}

/** Por que o recebimento está travado, ou o que registrar ele provoca. */
function receiptHint(status: MedicaoStatus, canApprove: boolean): string | null {
  if (status === "rascunho") return "Aprove a medição antes de registrar o recebimento.";
  if (status !== "aprovada") return null;
  return canApprove
    ? "Registrar o recebimento marca a medição como paga."
    : "O recebimento marca a medição como paga: só quem aprova medições registra.";
}

/**
 * Nota fiscal, vencimento, retenção, faturamento direto e recebimento de uma
 * medição. A nota vale em qualquer status; o recebimento, depois de aprovada.
 */
export function MedicaoBillingDialog({
  medicao,
  trigger,
}: {
  medicao: MedicaoBilling;
  trigger: ReactNode;
}) {
  const setBilling = useMutation(api.medicoes.setBilling);
  const canApprove = useCan("medicoes.aprovar");
  const canReceive =
    medicao.status === "paga" || (medicao.status === "aprovada" && canApprove);
  const hint = receiptHint(medicao.status, canApprove);

  const [open, setOpen] = useState(false);
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceIssuedAt, setInvoiceIssuedAt] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [retention, setRetention] = useState("");
  const [directBilling, setDirectBilling] = useState("");
  const [receivedAt, setReceivedAt] = useState("");
  const [received, setReceived] = useState("");
  const [saving, setSaving] = useState(false);
  // O que o formulário mostrava ao abrir: só o que a pessoa mudou é enviado.
  const opened = useRef(billingFormOf(medicao));

  function reset() {
    const form = billingFormOf(medicao);
    opened.current = form;
    setInvoiceNumber(form.invoiceNumber);
    setInvoiceIssuedAt(form.invoiceIssuedAt);
    setDueDate(form.dueDate);
    setRetention(form.retention);
    setDirectBilling(form.directBilling);
    setReceivedAt(form.receivedAt);
    setReceived(form.received);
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
    if (canReceive && receivedCents === "invalid") {
      toast.error("Valor recebido inválido");
      return;
    }

    // Campo intocado fica de fora (o backend mantém o valor atual, inclusive
    // o que outra pessoa ou um agente gravou com o diálogo aberto); campo
    // esvaziado vai como `null`, que limpa.
    const before = opened.current;
    const ifChanged = <T,>(current: string, initial: string, value: T) =>
      current.trim() === initial.trim() ? undefined : value;

    setSaving(true);
    const ok = await runWithToast(
      () =>
        setBilling({
          medicaoId: medicao._id,
          invoiceNumber: ifChanged(
            invoiceNumber,
            before.invoiceNumber,
            invoiceNumber.trim() || null
          ),
          invoiceIssuedAt: ifChanged(
            invoiceIssuedAt,
            before.invoiceIssuedAt,
            civilDateFromInput(invoiceIssuedAt)
          ),
          dueDate: ifChanged(dueDate, before.dueDate, civilDateFromInput(dueDate)),
          retentionCents: ifChanged(retention, before.retention, retentionCents),
          directBillingCents: ifChanged(
            directBilling,
            before.directBilling,
            directBillingCents
          ),
          // Os campos podem ter sido travados com o diálogo aberto.
          ...(canReceive && receivedCents !== "invalid"
            ? {
                receivedAt: ifChanged(
                  receivedAt,
                  before.receivedAt,
                  civilDateFromInput(receivedAt)
                ),
                receivedCents: ifChanged(received, before.received, receivedCents),
              }
            : {}),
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

          <fieldset className="space-y-3" disabled={!canReceive}>
            <legend className="text-sm font-medium">Recebimento</legend>
            {hint ? (
              <p className="text-xs text-muted-foreground">{hint}</p>
            ) : null}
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
