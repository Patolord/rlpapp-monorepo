import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatCurrency, formatDate } from "@rlpapp/shared";
import { useMutation, useQuery } from "convex/react";
import { Pencil, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useCan } from "@/hooks/use-can";
import { runWithToast } from "@/lib/errors";

import { ExpenseDialog } from "./expense-dialog";
import { EXPENSE_CATEGORY_LABELS, type ProjectExpense } from "./labels";

/** Despesas da obra sem ordem de compra nem contrato. */
export function ExpensesCard({ projectId }: { projectId: Id<"projects"> }) {
  const expenses = useQuery(api.projectResults.listExpenses, { projectId });
  const removeExpense = useMutation(api.projectResults.removeExpense);
  const canWrite = useCan("resultado.write");

  async function handleRemove(expense: ProjectExpense) {
    if (!window.confirm(`Excluir a despesa "${expense.description}"?`)) return;
    await runWithToast(
      () => removeExpense({ expenseId: expense._id }),
      "Despesa excluída",
      "Não foi possível excluir a despesa"
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <CardTitle>Mão de obra própria e outras despesas</CardTitle>
        {canWrite ? (
          <ExpenseDialog
            projectId={projectId}
            trigger={
              <Button size="sm" variant="outline">
                <Plus />
                Nova despesa
              </Button>
            }
          />
        ) : null}
      </CardHeader>
      <CardContent>
        {expenses === undefined ? (
          <Skeleton className="h-24" />
        ) : expenses.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">
            Nenhuma despesa lançada nesta obra.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Data</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Descrição</TableHead>
                <TableHead className="text-right">Valor</TableHead>
                {canWrite ? <TableHead className="w-20" /> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {expenses.map((expense) => (
                <TableRow key={expense._id}>
                  <TableCell className="tabular-nums">{formatDate(expense.incurredAt)}</TableCell>
                  <TableCell>{EXPENSE_CATEGORY_LABELS[expense.category]}</TableCell>
                  <TableCell className="whitespace-normal">{expense.description}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {formatCurrency(expense.amountCents)}
                  </TableCell>
                  {canWrite ? (
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <ExpenseDialog
                          projectId={projectId}
                          expense={expense}
                          trigger={
                            <Button variant="ghost" size="icon" title="Corrigir despesa">
                              <Pencil />
                            </Button>
                          }
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Excluir despesa"
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => void handleRemove(expense)}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
