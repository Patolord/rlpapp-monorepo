import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatCurrency } from "@rlpapp/shared";
import { useMutation, useQuery } from "convex/react";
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
import { runWithToast } from "@/lib/errors";

import { COST_LINE_LABELS, type CostLineKey, type ProjectResult } from "./labels";

type LineForm = { budget: string; expected: string };
type BudgetForm = Record<CostLineKey, LineForm> & {
  tax: string;
  takeoffId: Id<"takeoffs"> | null;
};

function formOf(result: ProjectResult): BudgetForm {
  const line = (key: CostLineKey): LineForm => {
    const values = result.lines.find((item) => item.key === key);
    return {
      budget: toCurrencyInput(values?.budgetCents),
      expected: toCurrencyInput(values?.expectedOverrideCents),
    };
  };
  return {
    material: line("material"),
    labor: line("labor"),
    other: line("other"),
    tax: result.taxPercent === null ? "" : String(result.taxPercent).replace(".", ","),
    takeoffId: result.takeoffId,
  };
}

/** "8,5" → 8.5; vazio → null (não informado, diferente de zero). */
function parsePercent(value: string): number | null | "invalid" {
  const text = value.trim().replace(/%$/, "").trim();
  if (!text) return null;
  if (!/^\d{1,2}([.,]\d+)?$/.test(text)) return "invalid";
  return Number(text.replace(",", "."));
}

const LINE_KEYS = ["material", "labor", "other"] as const;

/** Custo orçado por linha, o que a engenharia espera gastar e o imposto da obra. */
export function BudgetDialog({
  projectId,
  result,
  trigger,
}: {
  projectId: Id<"projects">;
  result: ProjectResult;
  trigger: ReactNode;
}) {
  const saveBudget = useMutation(api.projectResults.saveBudget);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(() => formOf(result));
  const [saving, setSaving] = useState(false);
  const published = useQuery(api.projectResults.publishedBudgets, open ? { projectId } : "skip");

  function setLine(key: CostLineKey, change: Partial<LineForm>) {
    setForm((current) => ({ ...current, [key]: { ...current[key], ...change } }));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const taxPercent = parsePercent(form.tax);
    if (taxPercent === "invalid") {
      toast.error("Imposto inválido");
      return;
    }
    const cents: Record<string, number | null> = {};
    for (const key of LINE_KEYS) {
      for (const field of ["budget", "expected"] as const) {
        const value = parseOptionalCents(form[key][field]);
        if (value === "invalid") {
          toast.error(`Valor inválido em ${COST_LINE_LABELS[key]}`);
          return;
        }
        cents[`${key}.${field}`] = value;
      }
    }
    setSaving(true);
    const saved = await runWithToast(
      () =>
        saveBudget({
          projectId,
          materialCents: cents["material.budget"] ?? null,
          laborCents: cents["labor.budget"] ?? null,
          otherCents: cents["other.budget"] ?? null,
          expectedMaterialCents: cents["material.expected"] ?? null,
          expectedLaborCents: cents["labor.expected"] ?? null,
          expectedOtherCents: cents["other.expected"] ?? null,
          taxPercent,
          takeoffId: form.takeoffId,
        }),
      "Custo orçado salvo",
      "Não foi possível salvar o custo orçado"
    );
    setSaving(false);
    if (saved) setOpen(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setForm(formOf(result));
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Custo orçado da obra</DialogTitle>
          <DialogDescription>
            O custo sem BDI. Deixe em branco o que ainda não sabe: vazio é diferente de zero.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5">
          {published && published.length > 0 ? (
            <div className="space-y-2">
              <p className="text-sm font-medium">Copiar de um orçamento publicado</p>
              {published.map((budget) => (
                <Button
                  key={budget.takeoffId}
                  type="button"
                  variant="outline"
                  className="h-auto w-full justify-between gap-3 py-2 text-left whitespace-normal"
                  onClick={() =>
                    setForm((current) => ({
                      ...current,
                      takeoffId: budget.takeoffId,
                      material: { ...current.material, budget: toCurrencyInput(budget.materialCents) },
                      labor: { ...current.labor, budget: toCurrencyInput(budget.laborCents) },
                      other: { ...current.other, budget: toCurrencyInput(budget.otherCents) },
                    }))
                  }
                >
                  <span>{budget.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    venda {formatCurrency(budget.proposalCents)}
                  </span>
                </Button>
              ))}
            </div>
          ) : null}

          <div className="grid grid-cols-[minmax(0,1fr)_repeat(2,minmax(0,1.2fr))] items-center gap-3">
            <span />
            <span className="text-xs font-medium text-muted-foreground">Orçado (R$)</span>
            <span className="text-xs font-medium text-muted-foreground">
              Previsto, se mudou (R$)
            </span>
            {LINE_KEYS.map((key) => (
              <LineInputs
                key={key}
                label={COST_LINE_LABELS[key]}
                value={form[key]}
                onChange={(change) => setLine(key, change)}
              />
            ))}
          </div>

          <div className="space-y-2">
            <Label htmlFor="budget-tax">Imposto sobre o faturamento (%)</Label>
            <Input
              id="budget-tax"
              inputMode="decimal"
              className="max-w-32"
              value={form.tax}
              onChange={(event) => setForm((current) => ({ ...current, tax: event.target.value }))}
            />
            <p className="text-xs text-muted-foreground">
              Incide sobre o contrato menos o material faturado direto ao cliente.
            </p>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="animate-spin" />}
              Salvar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LineInputs({
  label,
  value,
  onChange,
}: {
  label: string;
  value: LineForm;
  onChange: (change: Partial<LineForm>) => void;
}) {
  return (
    <>
      <span className="text-sm">{label}</span>
      <Input
        aria-label={`${label}: orçado`}
        inputMode="decimal"
        value={value.budget}
        onChange={(event) => onChange({ budget: event.target.value })}
      />
      <Input
        aria-label={`${label}: previsto`}
        inputMode="decimal"
        placeholder="igual ao orçado"
        value={value.expected}
        onChange={(event) => onChange({ expected: event.target.value })}
      />
    </>
  );
}
