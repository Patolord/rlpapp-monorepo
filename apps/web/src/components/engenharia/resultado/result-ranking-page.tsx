import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatCurrency } from "@rlpapp/shared";
import { EmptyState } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { ChartNoAxesColumn } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { obraLinkSlug } from "@/lib/engenharia/obra-paths";
import { cn } from "@/lib/utils";

import { GAP_SHORT_LABELS, type ResultGap } from "./labels";
import { formatSigned, varianceClass } from "./variance";

function gapText(gaps: readonly ResultGap[]): string {
  const missing = gaps.map((gap) => GAP_SHORT_LABELS[gap]);
  return missing.length === 0 ? "" : `Falta ${missing.join(", ")}`;
}

/** Obras não arquivadas, da que mais perdeu lucro em relação ao orçado para a que mais ganhou. */
export function ResultRankingPage() {
  const rows = useQuery(api.projectResults.ranking, {});
  const complete = rows?.filter((row) => row.varianceCents !== null).length ?? 0;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">Resultado das obras</h1>
        <p className="text-sm text-muted-foreground">
          Primeiro as obras que mais perderam lucro em relação ao orçado.
          {rows && rows.length > 0
            ? ` ${complete} de ${rows.length} com os dados completos.`
            : ""}
        </p>
      </div>

      {rows === undefined ? (
        <Card className="h-64 animate-pulse" />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ChartNoAxesColumn />}
            title="Nenhuma obra cadastrada"
            description="O resultado aparece aqui quando houver obras."
          />
        </Card>
      ) : (
        <Card>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Obra</TableHead>
                  <TableHead className="text-right">Contratos</TableHead>
                  <TableHead className="text-right">Comprometido</TableHead>
                  <TableHead className="text-right">Lucro orçado</TableHead>
                  <TableHead className="text-right">Lucro previsto</TableHead>
                  <TableHead className="text-right">Margem</TableHead>
                  <TableHead className="text-right">Diferença</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.projectId}>
                    <TableCell>
                      <Link
                        to="/engenharia/obras/$obraSlug/resultado"
                        params={{
                          obraSlug: obraLinkSlug({ slug: row.projectSlug, _id: row.projectId }),
                        }}
                        className="block font-medium hover:underline"
                      >
                        {row.legacyNumber ? `#${row.legacyNumber} · ` : ""}
                        {row.projectName}
                      </Link>
                      <div className="text-xs text-muted-foreground">
                        {row.gaps.length > 0 ? gapText(row.gaps) : (row.client ?? "—")}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.contractCents > 0 ? formatCurrency(row.contractCents) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.committedCents > 0 ? formatCurrency(row.committedCents) : "—"}
                    </TableCell>
                    {row.expectedProfitCents === null ||
                    row.budgetedProfitCents === null ||
                    row.varianceCents === null ? (
                      <TableCell colSpan={4} className="text-right text-muted-foreground">
                        Incompleto
                      </TableCell>
                    ) : (
                      <>
                        <TableCell className="text-right tabular-nums">
                          {formatCurrency(row.budgetedProfitCents)}
                        </TableCell>
                        <TableCell
                          className={cn(
                            "text-right font-semibold tabular-nums",
                            row.expectedProfitCents < 0 && "text-red-600"
                          )}
                        >
                          {formatCurrency(row.expectedProfitCents)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {row.expectedMarginPercent?.toLocaleString("pt-BR")}%
                        </TableCell>
                        <TableCell
                          className={cn("text-right tabular-nums", varianceClass(row.varianceCents))}
                        >
                          {formatSigned(row.varianceCents)}
                        </TableCell>
                      </>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
