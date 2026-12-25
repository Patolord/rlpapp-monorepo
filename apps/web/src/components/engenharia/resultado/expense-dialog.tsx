import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { Loader2 } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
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
  DialogTrigger,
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
import { civilDateFromInput, civilDateToInput } from "@/lib/civil-date";
import { runWithToast } from "@/lib/errors";

import { EXPENSE_CATEGORY_LABELS, type ProjectExpense } from "./labels";

type Category = ProjectExpense["category"];
const CATEGORIES = Object.keys(EXPENSE_CATEGORY_LABELS) as Category[];

function formOf(expense: ProjectExpense | undefined) {
  return {
    category: expense?.category ?? ("labor" satisfies Category as Category),
    description: expense?.description ?? "",
    amount: toCurrencyInput(expense?.amountCents),
    date: civilDateToInput(expense?.incurredAt ?? Date.now()),
  };
}

/** Lança ou corrige uma despesa que não tem ordem de compra nem contrato. */
export function ExpenseDialog({
  projectId,
  expense,
  trigger,
}: {
  projectId: Id<"projects">;
  expense?: ProjectExpense;
  trigger: ReactNode;
}) {
  const addExpense = useMutation(api.projectResults.addExpense);
  const updateExpense = useMutation(api.projectResults.updateExpense);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(() => formOf(expense));
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const amountCents = parseOptionalCents(form.amount);
    const incurredAt = civilDateFromInput(form.date);
    if (amountCents === null || amountCents === "invalid" || amountCents <= 0) {
      toast.error("Informe o valor da despesa");
      return;
    }
    if (incurredAt === null) {
      toast.error("Informe a data da despesa");
      return;
    }
    const fields = {
      category: form.category,
      description: form.description,
      amountCents,
      incurredAt,
    };
    setSaving(true);
    const saved = await runWithToast(
      () =>
        expense
          ? updateExpense({ expenseId: expense._id, ...fields })
          : addExpense({ projectId, ...fields }),
      expense ? "Despesa corrigida" : "Despesa lançada",
      "Não foi possível salvar a despesa"
    );
    setSaving(false);
    if (saved) setOpen(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setForm(formOf(expense));
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{expense ? "Corrigir despesa" : "Nova despesa"}</DialogTitle>
          <DialogDescription>
            Só o que não tem ordem de compra nem contrato de empreiteiro, que já entram sozinhos.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="expense-category">Tipo</Label>
            <Select
              value={form.category}
              onValueChange={(value) =>
                setForm((current) => ({ ...current, category: value as Category }))
              }
            >
              <SelectTrigger id="expense-category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CATEGORIES.map((category) => (
                  <SelectItem key={category} value={category}>
                    {EXPENSE_CATEGORY_LABELS[category]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="expense-description">Descrição</Label>
            <Input
              id="expense-description"
              required
              maxLength={200}
              value={form.description}
              onChange={(event) =>
                setForm((current) => ({ ...current, description: event.target.value }))
              }
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="expense-amount">Valor (R$)</Label>
              <Input
                id="expense-amount"
                required
                inputMode="decimal"
                placeholder="0,00"
                value={form.amount}
                onChange={(event) =>
                  setForm((current) => ({ ...current, amount: event.target.value }))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="expense-date">Data</Label>
              <Input
                id="expense-date"
                type="date"
                required
                value={form.date}
                onChange={(event) =>
                  setForm((current) => ({ ...current, date: event.target.value }))
                }
              />
            </div>
          </div>
          {form.category === "labor" ? (
            <p className="text-xs text-muted-foreground">
              Lance o custo total da equipe no período, sem nome nem salário de ninguém.
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="animate-spin" />}
              Salvar despesa
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
