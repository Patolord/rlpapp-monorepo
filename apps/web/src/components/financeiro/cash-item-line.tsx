import { formatCurrency } from "@rlpapp/shared";
import { cashDayLabel } from "@rlpapp/shared/financeiro/cashflow";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import type { CashReviewItem } from "./cash";

/** Um valor a pagar ou a receber, com de onde ele vem e o que dá para fazer com ele. */
export function CashItemLine({
  item,
  day,
  note,
  action,
}: {
  item: CashReviewItem;
  /** Dia mostrado na frente; null = sem data. */
  day: string | null;
  note?: ReactNode;
  action?: ReactNode;
}) {
  const incoming = item.direction === "in";
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2.5 sm:gap-x-4 text-sm">
      <span className="w-14 shrink-0 sm:w-16 whitespace-nowrap text-slate-500 tabular-nums">
        {day ? cashDayLabel(day) : "sem data"}
      </span>
      <span className="min-w-0 flex-1 basis-36 sm:basis-48">
        <span className="block text-slate-900">{item.label}</span>
        <span className="block text-xs text-slate-500">
          {item.projectSlug && item.projectName ? (
            <Link
              to={
                item.direction === "in"
                  ? "/engenharia/obras/$obraSlug/medicoes"
                  : "/engenharia/obras/$obraSlug/compras"
              }
              params={{ obraSlug: item.projectSlug }}
              className="hover:text-primary hover:underline"
            >
              {item.projectName}
            </Link>
          ) : null}
          {item.projectName && note ? " · " : null}
          {note}
        </span>
      </span>
      <span
        className={cn(
          "ml-auto font-medium tabular-nums",
          incoming ? "text-trend-positive" : "text-slate-900"
        )}
      >
        {incoming ? "+" : "−"}
        {formatCurrency(item.amountCents)}
      </span>
      {action}
    </li>
  );
}
