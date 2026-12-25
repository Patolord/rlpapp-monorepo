import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatCurrency } from "@rlpapp/shared";
import { splitInstallments } from "@rlpapp/shared/financeiro/cashflow";
import { useMutation, useQuery } from "convex/react";
import { Plus, X } from "lucide-react";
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
import { Skeleton } from "@/components/ui/skeleton";
import { runWithToast } from "@/lib/errors";

import type { CashForecast, PaymentSource } from "./cash";

type Plan = NonNullable<ReturnType<typeof usePlan>>;
type Row = { dueOn: string; amount: string; paidOn: string };

function usePlan(source: PaymentSource) {
  return useQuery(api.cashflow.getPlan, { source });
}

/** As parcelas de uma OC ou de um contrato de empreiteiro, e quais já foram pagas. */
export function PlanDialog({
  source,
  balance,
  today,
  onClose,
}: {
  source: PaymentSource;
  balance: CashForecast["balance"];
  today: string;
  onClose: () => void;
}) {
  const plan = usePlan(source);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Parcelas</DialogTitle>
          <DialogDescription>
            {plan
              ? [plan.title, plan.projectName, formatCurrency(plan.amountCents)]
                  .filter(Boolean)
                  .join(" · ")
              : "Carregando…"}
          </DialogDescription>
        </DialogHeader>
        {plan ? (
          <PlanForm
            source={source}
            plan={plan}
            balanceDay={balance?.day ?? null}
            today={today}
            onClose={onClose}
          />
        ) : (
          <Skeleton className="h-40" />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PlanForm({
  source,
  plan,
  balanceDay,
  today,
  onClose,
}: {
  source: PaymentSource;
  plan: Plan;
  balanceDay: string | null;
  today: string;
  onClose: () => void;
}) {
  const save = useMutation(api.cashflow.savePlan);
  const [rows, setRows] = useState<Row[]>(() =>
    plan.installments.length > 0
      ? plan.installments.map((installment) => ({
          dueOn: installment.dueOn,
          amount: toCurrencyInput(installment.amountCents),
          paidOn: installment.paidOn ?? "",
        }))
      : [{ dueOn: "", amount: toCurrencyInput(plan.amountCents), paidOn: "" }]
  );
  // A versão em que o formulário abriu, mesmo que a consulta traga outra depois.
  const [expectedUpdatedAt] = useState(plan.updatedAt);
  const [count, setCount] = useState("3");
  const [saving, setSaving] = useState(false);

  const amounts = rows.map((row) => parseOptionalCents(row.amount));
  const planned = amounts.reduce<number>(
    (sum, cents) => sum + (typeof cents === "number" ? cents : 0),
    0
  );
  const missing = plan.amountCents - planned;
  const change = (index: number, fields: Partial<Row>) =>
    setRows((current) => current.map((row, at) => (at === index ? { ...row, ...fields } : row)));

  /** Refaz as parcelas em aberto; as pagas ficam como estão. */
  function handleSplit() {
    const paid = rows.filter((row) => row.paidOn);
    const paidCents = paid.reduce((sum, row) => {
      const cents = parseOptionalCents(row.amount);
      return sum + (typeof cents === "number" ? cents : 0);
    }, 0);
    const parts = Number(count);
    if (!Number.isInteger(parts) || parts < 1 || parts > 48) {
      toast.error("Informe de 1 a 48 parcelas");
      return;
    }
    const openCents = plan.amountCents - paidCents;
    if (openCents < parts) {
      toast.error("Não há valor em aberto para dividir");
      return;
    }
    const first = rows.find((row) => !row.paidOn && row.dueOn)?.dueOn ?? today;
    setRows([
      ...paid,
      ...splitInstallments(openCents, parts, first).map((part) => ({
        dueOn: part.dueOn,
        amount: toCurrencyInput(part.amountCents),
        paidOn: "",
      })),
    ]);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const installments: Plan["installments"] = [];
    for (const [index, row] of rows.entries()) {
      const amountCents = amounts[index];
      if (typeof amountCents !== "number") {
        toast.error(`Informe o valor da parcela ${index + 1}`);
        return;
      }
      installments.push({ dueOn: row.dueOn, amountCents, paidOn: row.paidOn || undefined });
    }
    setSaving(true);
    const saved = await runWithToast(
      () => save({ source, installments, expectedUpdatedAt }),
      "Parcelas salvas",
      "Não foi possível salvar as parcelas"
    );
    setSaving(false);
    if (saved) onClose();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Label htmlFor="plan-count">Dividir em</Label>
        <Input
          id="plan-count"
          inputMode="numeric"
          className="w-16"
          value={count}
          onChange={(event) => setCount(event.target.value)}
        />
        <span>parcelas mensais</span>
        <Button type="button" size="sm" variant="outline" onClick={handleSplit}>
          Dividir
        </Button>
      </div>
      <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
        <div className="hidden grid-cols-[1fr_1fr_1fr_2rem] gap-2 text-xs font-medium text-muted-foreground sm:grid">
          <span>Vencimento</span>
          <span>Valor (R$)</span>
          <span>Pago em</span>
        </div>
        {rows.map((row, index) => (
          <div
            key={index}
            className="grid grid-cols-[1fr_1fr_2rem] items-center gap-2 border-b pb-2 sm:grid-cols-[1fr_1fr_1fr_2rem] sm:border-0 sm:pb-0"
          >
            <Input
              type="date"
              required
              aria-label={`Vencimento da parcela ${index + 1}`}
              value={row.dueOn}
              onChange={(event) => change(index, { dueOn: event.target.value })}
            />
            <Input
              required
              inputMode="decimal"
              aria-label={`Valor da parcela ${index + 1}`}
              value={row.amount}
              onChange={(event) => change(index, { amount: event.target.value })}
            />
            {/* No celular, o pagamento vai para a segunda linha, com o nome ao lado. */}
            <span className="order-last text-right text-xs text-muted-foreground sm:hidden">
              Pago em
            </span>
            <Input
              type="date"
              className="order-last sm:order-none"
              max={today}
              aria-label={`Pagamento da parcela ${index + 1}`}
              value={row.paidOn}
              onChange={(event) => change(index, { paidOn: event.target.value })}
            />
            <button
              type="button"
              aria-label={`Tirar a parcela ${index + 1}`}
              className="flex size-8 items-center justify-center rounded text-slate-400 hover:text-destructive"
              onClick={() => setRows((current) => current.filter((_, at) => at !== index))}
            >
              <X className="size-4" />
            </button>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() =>
            setRows((current) => [
              ...current,
              { dueOn: "", amount: toCurrencyInput(Math.max(0, missing)), paidOn: "" },
            ])
          }
        >
          <Plus />
          Parcela
        </Button>
        {missing > 0 ? (
          <span>Faltam {formatCurrency(missing)} sem data</span>
        ) : missing < 0 ? (
          <span className="text-destructive">
            {formatCurrency(-missing)} acima do valor total
          </span>
        ) : (
          <span>As parcelas somam o total</span>
        )}
      </div>
      {balanceDay ? (
        <p className="text-xs text-muted-foreground">
          O que foi pago até {balanceDay.split("-").reverse().join("/")} já está no saldo informado.
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" disabled={saving || missing < 0}>
          Salvar parcelas
        </Button>
      </DialogFooter>
    </form>
  );
}
