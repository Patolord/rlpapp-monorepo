import { formatCurrency } from "@rlpapp/shared";
import { cashDayLabel } from "@rlpapp/shared/financeiro/cashflow";
import { ChevronRight } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

import { paymentSourceOf, type CashMovement, type CashWeek, type PaymentSource } from "./cash";
import { CashItemLine } from "./cash-item-line";

function movementNote(movement: CashMovement): string | null {
  if (movement.settled) return movement.direction === "in" ? "recebido" : "pago";
  if (movement.late) return `venceu em ${cashDayLabel(movement.dueOn!)}`;
  if (movement.certainty === "estimated") return "estimativa";
  if (movement.certainty === "expected") return "prevista, ainda não aprovada";
  return null;
}

/** As 13 semanas; cada uma abre nos valores que entram e saem. */
export function CashWeeks({
  weeks,
  movements,
  hasBalance,
  canWrite,
  onPlan,
  onEntry,
}: {
  weeks: CashWeek[];
  movements: CashMovement[];
  hasBalance: boolean;
  canWrite: boolean;
  onPlan: (source: PaymentSource) => void;
  onEntry: (entryId: string) => void;
}) {
  const [open, setOpen] = useState<string | null>(
    () => weeks.find((week) => week.status !== "ok")?.start ?? null
  );
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Semana</TableHead>
            <TableHead className="hidden text-right sm:table-cell">Entra</TableHead>
            <TableHead className="hidden text-right sm:table-cell">Sai</TableHead>
            <TableHead className="hidden text-right sm:table-cell">Previsto</TableHead>
            <TableHead className="text-right">{hasBalance ? "Menor saldo" : "Acumulado"}</TableHead>
            <TableHead className="hidden sm:table-cell" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {weeks.map((week) => {
            const expanded = open === week.start;
            const items = movements.filter(
              (movement) => movement.day >= week.start && movement.day <= week.end
            );
            const badge =
              !hasBalance || week.status === "ok" ? null : week.status === "short" ? (
                <Badge variant="danger">Falta</Badge>
              ) : (
                <Badge variant="warning">
                  <span>
                    Depende<span className="max-sm:hidden"> das medições</span>
                  </span>
                </Badge>
              );
            return [
              <TableRow key={week.start}>
                <TableCell>
                  <button
                    type="button"
                    aria-expanded={expanded}
                    disabled={items.length === 0}
                    onClick={() => setOpen(expanded ? null : week.start)}
                    className="flex items-center gap-1.5 rounded font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:text-slate-500"
                  >
                    <ChevronRight
                      className={cn(
                        "size-4 text-slate-400",
                        expanded && "rotate-90",
                        items.length === 0 && "invisible"
                      )}
                    />
                    {cashDayLabel(week.start)} a {cashDayLabel(week.end)}
                  </button>
                </TableCell>
                <TableCell className="hidden text-right tabular-nums sm:table-cell">
                  {week.inCents ? formatCurrency(week.inCents) : "–"}
                </TableCell>
                <TableCell className="hidden text-right tabular-nums sm:table-cell">
                  {week.outCents ? formatCurrency(week.outCents) : "–"}
                </TableCell>
                <TableCell className="hidden text-right text-slate-500 tabular-nums sm:table-cell">
                  {week.expectedCents ? formatCurrency(week.expectedCents) : "–"}
                </TableCell>
                <TableCell
                  className={cn(
                    "text-right font-medium tabular-nums",
                    hasBalance && week.status !== "ok" && "text-destructive"
                  )}
                >
                  {formatCurrency(hasBalance ? week.lowCents : week.closingCents)}
                  {/* No celular não cabe a coluna do aviso. */}
                  {badge ? <div className="mt-1 sm:hidden">{badge}</div> : null}
                </TableCell>
                <TableCell className="hidden sm:table-cell">{badge}</TableCell>
              </TableRow>,
              expanded && items.length > 0 ? (
                <TableRow key={`${week.start}-items`} className="hover:bg-transparent">
                  <TableCell colSpan={6} className="bg-slate-50/70 px-2 whitespace-normal sm:px-8">
                    <ul className="divide-y divide-slate-100">
                      {items.map((movement, index) => {
                        const source = paymentSourceOf(movement);
                        const { kind, sourceId } = movement;
                        return (
                          <CashItemLine
                            key={`${sourceId ?? kind}-${index}`}
                            item={movement}
                            day={movement.day}
                            note={movementNote(movement)}
                            action={
                              !canWrite ? null : source ? (
                                <Button size="sm" variant="ghost" onClick={() => onPlan(source)}>
                                  Parcelas
                                </Button>
                              ) : kind === "entry" && sourceId ? (
                                <Button size="sm" variant="ghost" onClick={() => onEntry(sourceId)}>
                                  Editar
                                </Button>
                              ) : null
                            }
                          />
                        );
                      })}
                    </ul>
                  </TableCell>
                </TableRow>
              ) : null,
            ];
          })}
        </TableBody>
      </Table>
    </div>
  );
}
