import { api } from "@rlpapp/backend/convex/_generated/api";
import { useMutation } from "convex/react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { parseOptionalCents } from "@/components/engenharia/medicoes/medicao-billing-dialog";
import { toCurrencyInput } from "@/components/engenharia/medicoes/medicao-form-dialog";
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
import { runWithToast } from "@/lib/errors";

import { parsePercent, type CashForecast } from "./cash";

function percentInput(value: number | null): string {
  return value === null ? "" : String(value).replace(".", ",");
}

const FIELDS = [
  {
    key: "minimum",
    label: "Caixa mínimo (R$)",
    hint: "Abaixo disto a semana aparece como apertada. Vazio vale zero.",
  },
  {
    key: "charges",
    label: "Encargos sobre os salários (%)",
    hint: "INSS e FGTS da empresa, no dia 20. Pergunte à contabilidade.",
  },
  {
    key: "tax",
    label: "Imposto sobre o faturamento (%)",
    hint: "Do que foi faturado no mês, no dia 20 do seguinte.",
  },
  {
    key: "receivable",
    label: "Prazo para receber (dias)",
    hint: "Para medição aprovada sem vencimento, a partir da nota.",
  },
  {
    key: "payable",
    label: "Prazo para pagar (dias)",
    hint: "Para OC sem parcelas, a partir da entrega.",
  },
] as const;

/** O caixa mínimo, os percentuais e os prazos que a previsão usa quando não há data. */
export function CashSettingsDialog({
  settings,
  onClose,
}: {
  settings: CashForecast["settings"];
  onClose: () => void;
}) {
  const save = useMutation(api.cashflow.saveSettings);
  const [form, setForm] = useState({
    minimum: toCurrencyInput(settings.minimumCents),
    charges: percentInput(settings.payrollChargesPercent),
    tax: percentInput(settings.revenueTaxPercent),
    receivable: String(settings.receivableDays),
    payable: String(settings.payableDays),
  });
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const minimumCents = parseOptionalCents(form.minimum);
    const payrollChargesPercent = parsePercent(form.charges);
    const revenueTaxPercent = parsePercent(form.tax);
    if (minimumCents === "invalid") {
      toast.error("Caixa mínimo inválido");
      return;
    }
    if (payrollChargesPercent === "invalid" || revenueTaxPercent === "invalid") {
      toast.error("Percentual inválido. Use, por exemplo, 8,5");
      return;
    }
    setSaving(true);
    const saved = await runWithToast(
      () =>
        save({
          minimumCents,
          payrollChargesPercent,
          revenueTaxPercent,
          receivableDays: Number(form.receivable),
          payableDays: Number(form.payable),
        }),
      "Ajustes salvos",
      "Não foi possível salvar os ajustes"
    );
    setSaving(false);
    if (saved) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Ajustes da previsão</DialogTitle>
          <DialogDescription>
            O que ficar vazio não entra na conta, e a tela avisa que está faltando.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          {FIELDS.map(({ key, label, hint }) => (
            <div key={key} className="grid items-start gap-x-4 gap-y-1 sm:grid-cols-[1fr_9rem]">
              <div>
                <Label htmlFor={`cash-${key}`}>{label}</Label>
                <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
              </div>
              <Input
                id={`cash-${key}`}
                inputMode="decimal"
                required={key === "receivable" || key === "payable"}
                pattern={key === "receivable" || key === "payable" ? "\\d{1,3}" : undefined}
                value={form[key]}
                onChange={(event) =>
                  setForm((current) => ({ ...current, [key]: event.target.value }))
                }
              />
            </div>
          ))}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving}>
              Salvar ajustes
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
