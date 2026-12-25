import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatCurrency } from "@rlpapp/shared";
import { DISCIPLINE_LABELS, disciplineOf } from "@rlpapp/shared/compras/disciplines";
import { useQuery } from "convex/react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

import { formatSigned, varianceClass } from "./variance";

/** Vendido, orçado e comprado por disciplina; só na obra que veio de proposta aprovada. */
export function DisciplineTable({ projectId }: { projectId: Id<"projects"> }) {
  const rows = useQuery(api.projectResults.byDiscipline, { projectId });
  if (!rows || rows.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Por disciplina</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Disciplina</TableHead>
              <TableHead className="text-right">Vendido</TableHead>
              <TableHead className="text-right">Mão de obra orçada</TableHead>
              <TableHead className="text-right">Material orçado</TableHead>
              <TableHead className="text-right">Material comprado</TableHead>
              <TableHead className="text-right">Saldo de material</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const discipline = disciplineOf(row.discipline);
              const label = discipline ? DISCIPLINE_LABELS[discipline] : "Sem disciplina";
              const sheets =
                row.sheets.length > 0 ? row.sheets.join(", ") : "Fora do orçamento aprovado";
              const balance = row.materialCents - row.orderedCents;
              return (
                <TableRow key={row.discipline ?? "none"}>
                  <TableCell>
                    <div className="font-medium">{label}</div>
                    {sheets !== label && (
                      <div className="text-xs text-muted-foreground">{sheets}</div>
                    )}
                  </TableCell>
                  {[row.saleCents, row.laborCents, row.materialCents, row.orderedCents].map(
                    (cents, index) => (
                      <TableCell key={index} className="text-right tabular-nums">
                        {formatCurrency(cents)}
                      </TableCell>
                    )
                  )}
                  <TableCell className={cn("text-right tabular-nums", varianceClass(balance))}>
                    {formatSigned(balance)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <p className="mt-3 text-xs text-muted-foreground">
          Vendido e orçado ficam como o cliente aprovou. O comprado soma as ordens de compra pela
          disciplina informada nelas.
        </p>
      </CardContent>
    </Card>
  );
}
