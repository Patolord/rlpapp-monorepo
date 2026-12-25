import { DISCIPLINE_LABELS, disciplineOf } from "@rlpapp/shared/compras/disciplines";
import { formatCurrency } from "@rlpapp/shared";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { applyClosedValue, type ApprovalForm } from "@/lib/comercial/approval-form";
import { parseAmountInput } from "@/lib/compras/purchase-order-form";

import type { Proposal } from "./labels";

/** O que o cliente aprovou e por quanto; o desconto pode entrar no total. */
export function ApproveSheetsFields({
  form,
  setForm,
  sheets,
}: {
  form: ApprovalForm;
  setForm: (update: (current: ApprovalForm) => ApprovalForm) => void;
  sheets: Proposal["sheets"];
}) {
  const [closed, setClosed] = useState("");

  function changeSheet(name: string, patch: Partial<ApprovalForm["sheets"][string]>) {
    setForm((current) => ({
      ...current,
      sheets: { ...current.sheets, [name]: { ...current.sheets[name]!, ...patch } },
    }));
  }

  function distribute() {
    const total = parseAmountInput(closed);
    if (!total) {
      toast.error("Informe o valor fechado no formato 1.234,56");
      return;
    }
    setForm((current) => applyClosedValue(current, sheets, total));
    setClosed("");
  }

  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 text-sm font-semibold">O que o cliente aprovou</legend>
      <ul className="divide-y rounded-lg border">
        {sheets.map((sheet, index) => {
          const line = form.sheets[sheet.name]!;
          const discipline = disciplineOf(sheet.discipline);
          const label = discipline ? DISCIPLINE_LABELS[discipline] : "sem disciplina";
          return (
            <li key={sheet.name} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
              <Checkbox
                id={`approve-sheet-${index}`}
                checked={line.approved}
                onCheckedChange={(checked) => changeSheet(sheet.name, { approved: checked })}
              />
              <Label htmlFor={`approve-sheet-${index}`} className="min-w-40 flex-1 flex-col items-start gap-0.5">
                <span>{sheet.name}</span>
                <span className="text-xs font-normal text-muted-foreground tabular-nums">
                  Orçado {formatCurrency(sheet.proposalCents)}
                  {label === sheet.name ? "" : ` · ${label}`}
                </span>
              </Label>
              <Input
                aria-label={`Valor fechado de ${sheet.name}`}
                inputMode="decimal"
                className="w-36 text-right tabular-nums"
                disabled={!line.approved}
                value={line.sale}
                onChange={(event) => changeSheet(sheet.name, { sale: event.target.value })}
              />
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="approve-closed">Fechou por um valor total?</Label>
          <Input
            id="approve-closed"
            inputMode="decimal"
            placeholder="0,00"
            className="w-44 tabular-nums"
            value={closed}
            onChange={(event) => setClosed(event.target.value)}
          />
        </div>
        <Button type="button" variant="outline" onClick={distribute} disabled={!closed.trim()}>
          Dividir entre as disciplinas
        </Button>
      </div>
    </fieldset>
  );
}
