import { formatCurrency } from "@rlpapp/shared/formatters";
import { repairMargin, type RepairCosts } from "@rlpapp/shared/manutencao/repairQuotes";

import { cn } from "@/lib/utils";

/** O que sobra do preço depois do custo previsto. Só o escritório vê. */
export function QuoteMargin({ priceCents, costs }: { priceCents: number; costs: RepairCosts }) {
  const { leftCents, share } = repairMargin(priceCents, costs);
  return (
    <p className="flex items-baseline justify-between gap-4 text-sm">
      <span className="text-muted-foreground">Sobra antes dos impostos</span>
      <span
        className={cn("font-semibold tabular-nums", leftCents < 0 && "text-destructive")}
      >
        {formatCurrency(leftCents)}
        {share === null ? null : ` (${Math.round(share * 100)}%)`}
      </span>
    </p>
  );
}
