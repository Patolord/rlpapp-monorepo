import { formatCurrency } from "@rlpapp/shared";
import { CASH_ENTRY_CATEGORY_LABELS } from "@rlpapp/shared/financeiro/cashflow";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type { CashEntry } from "./cash";

const SHOWN = 8;

function formatDay(day: string): string {
  return day.split("-").reverse().join("/");
}

function whenLabel(entry: CashEntry): string {
  if (entry.monthly) {
    const end = entry.endsOn ? `, até ${formatDay(entry.endsOn)}` : "";
    return `Todo dia ${Number(entry.dueOn.slice(8))}${end}`;
  }
  if (entry.settledOn) {
    return `${entry.direction === "in" ? "Recebido" : "Pago"} em ${formatDay(entry.settledOn)}`;
  }
  return `Vence em ${formatDay(entry.dueOn)}`;
}

/** As contas lançadas à mão: as mensais primeiro, depois as avulsas mais novas. */
export function CashEntries({
  entries,
  canWrite,
  onEdit,
}: {
  entries: CashEntry[];
  canWrite: boolean;
  onEdit: (entry: CashEntry) => void;
}) {
  const [all, setAll] = useState(false);
  if (entries.length === 0) {
    return (
      <p className="py-6 text-sm text-slate-500">
        Nenhuma conta lançada. Comece pelo que se repete: aluguel, contador, financiamento dos
        carros, retirada dos sócios e as mensalidades de manutenção que entram.
      </p>
    );
  }
  return (
    <>
      <ul className="mt-2 divide-y divide-slate-100">
        {(all ? entries : entries.slice(0, SHOWN)).map((entry) => (
          <li key={entry._id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm">
            <span className="min-w-0 flex-1 basis-40">
              <span className="block text-slate-900">{entry.description}</span>
              <span className="block text-xs text-slate-500">
                {CASH_ENTRY_CATEGORY_LABELS[entry.category]} · {whenLabel(entry)}
              </span>
            </span>
            <span
              className={cn(
                "font-medium tabular-nums",
                entry.direction === "in" ? "text-trend-positive" : "text-slate-900"
              )}
            >
              {entry.direction === "in" ? "+" : "−"}
              {formatCurrency(entry.amountCents)}
            </span>
            {canWrite ? (
              <Button size="sm" variant="ghost" onClick={() => onEdit(entry)}>
                Editar
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {!all && entries.length > SHOWN ? (
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          Ver todas ({entries.length})
        </Button>
      ) : null}
    </>
  );
}
