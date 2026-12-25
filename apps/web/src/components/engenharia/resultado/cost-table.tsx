import { formatCurrency } from "@rlpapp/shared";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

import { COST_LINE_LABELS, type CostLineKey, type ProjectResult } from "./labels";
import { formatSigned, varianceClass } from "./variance";

/** Custo por linha (orçado, comprometido, previsto) e a conta até o lucro. */
export function CostTable({ result, obraSlug }: { result: ProjectResult; obraSlug: string }) {
  const sources: Record<CostLineKey, ReactNode> = {
    material: (
      <Link
        to="/engenharia/obras/$obraSlug/compras"
        params={{ obraSlug }}
        className="hover:underline"
      >
        {result.purchaseOrderCount === 1
          ? "1 ordem de compra"
          : `${result.purchaseOrderCount} ordens de compra`}
      </Link>
    ),
    labor: (
      <>
        <Link
          to="/engenharia/obras/$obraSlug/contratos"
          params={{ obraSlug }}
          className="hover:underline"
        >
          Empreiteiros {formatCurrency(result.contractorCents)}
        </Link>
        {" · "}Própria {formatCurrency(result.ownLaborCents)}
      </>
    ),
    other: "Despesas lançadas abaixo",
  };
  const profitRows = [
    { label: "Contratos com o cliente", budgeted: result.contractCents, expected: result.contractCents },
    {
      label:
        result.taxPercent === null
          ? "Imposto"
          : `Imposto (${result.taxPercent.toLocaleString("pt-BR")}% do que a RLP fatura)`,
      budgeted: result.taxCents === null ? null : -result.taxCents,
      expected: result.taxCents === null ? null : -result.taxCents,
    },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Custo e lucro</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Linha</TableHead>
              <TableHead className="text-right">Orçado</TableHead>
              <TableHead className="text-right">Comprometido</TableHead>
              <TableHead className="text-right">Previsto</TableHead>
              <TableHead className="text-right">Diferença</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.lines.map((line) => {
              const variance =
                line.budgetCents === null ? null : line.budgetCents - line.expectedCents;
              return (
                <TableRow key={line.key}>
                  <TableCell>
                    <div className="font-medium">{COST_LINE_LABELS[line.key]}</div>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      {sources[line.key]}
                    </div>
                  </TableCell>
                  <MoneyCell cents={line.budgetCents} />
                  <MoneyCell cents={line.committedCents} />
                  <MoneyCell cents={line.expectedCents} />
                  <VarianceCell cents={variance} />
                </TableRow>
              );
            })}
            <TableRow className="font-medium">
              <TableCell>Custo total</TableCell>
              <MoneyCell cents={result.gaps.includes("budget") ? null : result.budgetCents} />
              <MoneyCell cents={result.committedCents} />
              <MoneyCell cents={result.expectedCents} />
              <VarianceCell cents={result.varianceCents} />
            </TableRow>
            {profitRows.map((row) => (
              <TableRow key={row.label} className="text-muted-foreground">
                <TableCell>{row.label}</TableCell>
                <MoneyCell cents={row.budgeted} />
                <TableCell />
                <MoneyCell cents={row.expected} />
                <TableCell />
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="font-semibold">Lucro</TableCell>
              <MoneyCell cents={result.budgetedProfitCents} className="font-semibold" />
              <TableCell />
              <MoneyCell cents={result.expectedProfitCents} className="font-semibold" />
              <VarianceCell cents={result.varianceCents} />
            </TableRow>
          </TableFooter>
        </Table>
        <p className="mt-3 text-xs text-muted-foreground">
          O previsto é o orçado (ou o que a engenharia espera gastar) e nunca fica abaixo do que já
          está comprometido.
        </p>
      </CardContent>
    </Card>
  );
}

function MoneyCell({ cents, className }: { cents: number | null; className?: string }) {
  return (
    <TableCell className={cn("text-right tabular-nums", className)}>
      {cents === null ? "—" : formatCurrency(cents)}
    </TableCell>
  );
}

function VarianceCell({ cents }: { cents: number | null }) {
  return (
    <TableCell
      className={cn("text-right tabular-nums", cents === null ? undefined : varianceClass(cents))}
    >
      {cents === null ? "—" : formatSigned(cents)}
    </TableCell>
  );
}
