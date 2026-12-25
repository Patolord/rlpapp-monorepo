import { formatCurrency } from "@rlpapp/shared";
import type { ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

import type { ProjectResult } from "./labels";
import { formatVariance } from "./variance";

/** Os quatro números da obra: o contrato, o comprometido, o que sobra e o lucro previsto. */
export function ResultSummary({ result }: { result: ProjectResult }) {
  const profit = result.expectedProfitCents;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <SummaryCard label="Contratos com o cliente" value={formatCurrency(result.contractCents)}>
        {result.directBilledCents > 0
          ? `${formatCurrency(result.directBilledCents)} faturados direto ao cliente`
          : "base e aditivos"}
      </SummaryCard>
      <SummaryCard label="Comprometido" value={formatCurrency(result.committedCents)}>
        compras, empreiteiros e despesas
      </SummaryCard>
      <SummaryCard
        label="Contrato menos comprometido"
        value={formatCurrency(result.uncommittedCents)}
        negative={result.uncommittedCents < 0}
      >
        antes do imposto e do que falta comprar
      </SummaryCard>
      <SummaryCard
        label="Lucro previsto"
        value={profit === null ? "Incompleto" : formatCurrency(profit)}
        muted={profit === null}
        negative={profit !== null && profit < 0}
      >
        {profit === null || result.varianceCents === null
          ? "veja abaixo o que falta"
          : `${result.expectedMarginPercent?.toLocaleString("pt-BR")}% do contrato · ${formatVariance(result.varianceCents)}`}
      </SummaryCard>
    </div>
  );
}

function SummaryCard({
  label,
  value,
  negative,
  muted,
  children,
}: {
  label: string;
  value: string;
  negative?: boolean;
  muted?: boolean;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardContent className="space-y-1">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p
          className={cn(
            "text-2xl font-bold tabular-nums",
            negative && "text-red-600",
            muted && "text-muted-foreground"
          )}
        >
          {value}
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">{children}</p>
      </CardContent>
    </Card>
  );
}
