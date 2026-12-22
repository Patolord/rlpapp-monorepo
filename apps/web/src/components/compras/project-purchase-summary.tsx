import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatCurrency } from "@rlpapp/shared";
import { useQuery } from "convex/react";
import type { ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * Contrato de material da obra, o total comprado em OCs (sem rascunhos,
 * canceladas e reemitidas) e o saldo entre os dois.
 */
export function ProjectPurchaseSummary({ projectId }: { projectId: Id<"projects"> }) {
  const summary = useQuery(api.purchaseOrders.projectSummary, { projectId });

  if (summary === undefined) {
    return (
      <div className="grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Card key={i} className="h-[92px] animate-pulse" />
        ))}
      </div>
    );
  }

  const balance = summary.balanceCents;
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <SummaryCard
        label={summary.contractsComplete ? "Contrato de material" : "Contrato de material (parcial)"}
        value={
          summary.materialsContractCents === null ? (
            <span className="text-muted-foreground">Não informado</span>
          ) : (
            formatCurrency(summary.materialsContractCents)
          )
        }
        detail={
          !summary.contractsComplete
            ? `Soma dos primeiros ${summary.contractCount} contratos de venda: a obra tem mais do que o resumo lê`
            : summary.contractCount === 0
              ? "Nenhum contrato de venda na obra"
              : summary.materialsContractCents === null
                ? "O contrato não separa o valor de material"
                : `${summary.contractCount} ${summary.contractCount === 1 ? "contrato" : "contratos"} de venda`
        }
      />
      <SummaryCard
        label={summary.ordersComplete ? "Comprado" : "Comprado (parcial)"}
        value={formatCurrency(summary.purchasedCents)}
        detail={
          summary.ordersComplete
            ? `Direto ${formatCurrency(summary.purchasedDirectCents)} · RLP ${formatCurrency(
                summary.purchasedRlpCents
              )}`
            : `Soma das primeiras ${summary.orderCount} OCs: a obra tem mais do que o resumo lê`
        }
      />
      <SummaryCard
        label="Saldo"
        value={
          balance === null ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <span className={cn(balance < 0 && "text-destructive")}>{formatCurrency(balance)}</span>
          )
        }
        detail={
          !summary.complete
            ? summary.ordersComplete
              ? "Sem saldo: a obra tem mais contratos do que o resumo lê"
              : "Sem saldo: a obra tem mais OCs do que o resumo lê"
            : balance === null
              ? "Sem valor de material no contrato"
              : balance < 0
                ? "Compras acima do contrato de material"
                : "Contrato de material menos o comprado"
        }
      />
    </div>
  );
}

function SummaryCard({
  label,
  value,
  detail,
}: {
  label: string;
  value: ReactNode;
  detail: string;
}) {
  return (
    <Card>
      <CardContent className="space-y-1">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="text-xl font-semibold tabular-nums">{value}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </CardContent>
    </Card>
  );
}
