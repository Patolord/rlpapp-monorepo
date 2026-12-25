import { api } from "@rlpapp/backend/convex/_generated/api";
import {
  CASH_ENTRY_CATEGORIES,
  CASH_ENTRY_CATEGORY_LABELS,
  type CashDirection,
  type CashEntryCategory,
} from "@rlpapp/shared/financeiro/cashflow";
import { useMutation } from "convex/react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { parseOptionalCents } from "@/components/engenharia/medicoes/medicao-billing-dialog";
import { toCurrencyInput } from "@/components/engenharia/medicoes/medicao-form-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { runWithToast } from "@/lib/errors";

import type { CashEntry } from "./cash";

/** Lança ou corrige uma conta que não tem medição, OC, contrato nem folha no app. */
export function EntryDialog({
  entry,
  today,
  onClose,
}: {
  entry?: CashEntry;
  today: string;
  onClose: () => void;
}) {
  const add = useMutation(api.cashflow.addEntry);
  const update = useMutation(api.cashflow.updateEntry);
  const remove = useMutation(api.cashflow.removeEntry);
  const [form, setForm] = useState({
    direction: entry?.direction ?? ("out" as CashDirection),
    category: entry?.category ?? ("rent" as CashEntryCategory),
    description: entry?.description ?? "",
    amount: toCurrencyInput(entry?.amountCents),
    dueOn: entry?.dueOn ?? today,
    monthly: entry?.monthly ?? false,
    endsOn: entry?.endsOn ?? "",
    settledOn: entry?.settledOn ?? "",
  });
  const [saving, setSaving] = useState(false);
  const change = (fields: Partial<typeof form>) => setForm((current) => ({ ...current, ...fields }));
  const incoming = form.direction === "in";

  async function run(action: () => Promise<unknown>, done: string) {
    setSaving(true);
    const saved = await runWithToast(action, done, "Não foi possível salvar o lançamento");
    setSaving(false);
    if (saved) onClose();
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const amountCents = parseOptionalCents(form.amount);
    if (amountCents === null || amountCents === "invalid") {
      toast.error("Informe o valor do lançamento");
      return;
    }
    const fields = {
      direction: form.direction,
      category: form.category,
      description: form.description,
      amountCents,
      dueOn: form.dueOn,
      monthly: form.monthly,
      endsOn: form.monthly ? form.endsOn || null : null,
      settledOn: form.monthly ? null : form.settledOn || null,
    };
    void run(
      () => (entry ? update({ entryId: entry._id, ...fields }) : add(fields)),
      entry ? "Lançamento corrigido" : "Lançamento salvo"
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{entry ? "Editar lançamento" : "Novo lançamento"}</DialogTitle>
          <DialogDescription>
            Só o que ainda não está no app. Medições, ordens de compra e folha já entram sozinhas.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="entry-direction">Movimento</Label>
              <Select
                value={form.direction}
                onValueChange={(value) => change({ direction: value as CashDirection })}
              >
                <SelectTrigger id="entry-direction">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="out">Sai do caixa</SelectItem>
                  <SelectItem value="in">Entra no caixa</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="entry-category">Tipo</Label>
              <Select
                value={form.category}
                onValueChange={(value) => change({ category: value as CashEntryCategory })}
              >
                <SelectTrigger id="entry-category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CASH_ENTRY_CATEGORIES.map((category) => (
                    <SelectItem key={category} value={category}>
                      {CASH_ENTRY_CATEGORY_LABELS[category]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="entry-description">Descrição</Label>
            <Input
              id="entry-description"
              required
              maxLength={200}
              value={form.description}
              onChange={(event) => change({ description: event.target.value })}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="entry-amount">Valor (R$)</Label>
              <Input
                id="entry-amount"
                required
                inputMode="decimal"
                placeholder="0,00"
                value={form.amount}
                onChange={(event) => change({ amount: event.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="entry-due">{form.monthly ? "Primeiro vencimento" : "Vencimento"}</Label>
              <Input
                id="entry-due"
                type="date"
                required
                value={form.dueOn}
                onChange={(event) => change({ dueOn: event.target.value })}
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="entry-monthly"
              checked={form.monthly}
              onCheckedChange={(checked) => change({ monthly: checked === true })}
            />
            <Label htmlFor="entry-monthly">Repete todo mês</Label>
          </div>
          <div className="space-y-2">
            {form.monthly ? (
              <>
                <Label htmlFor="entry-ends">Até quando (vazio = sem fim)</Label>
                <Input
                  id="entry-ends"
                  type="date"
                  min={form.dueOn}
                  value={form.endsOn}
                  onChange={(event) => change({ endsOn: event.target.value })}
                />
              </>
            ) : (
              <>
                <Label htmlFor="entry-settled">
                  {incoming ? "Recebido em (vazio = a receber)" : "Pago em (vazio = a pagar)"}
                </Label>
                <Input
                  id="entry-settled"
                  type="date"
                  max={today}
                  value={form.settledOn}
                  onChange={(event) => change({ settledOn: event.target.value })}
                />
              </>
            )}
          </div>
          <DialogFooter>
            {entry ? (
              <Button
                type="button"
                variant="ghost"
                className="text-destructive sm:mr-auto"
                disabled={saving}
                onClick={() => {
                  if (window.confirm(`Excluir "${entry.description}"?`)) {
                    void run(() => remove({ entryId: entry._id }), "Lançamento excluído");
                  }
                }}
              >
                Excluir
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving}>
              Salvar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
