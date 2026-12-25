import { formatCurrency } from "@rlpapp/shared";
import { Link } from "@tanstack/react-router";

import { DashboardCardTitle, cardCls } from "@/components/dashboard/dashboard-card";
import { Skeleton } from "@/components/ui/skeleton";
import type { MoneyTotals } from "@/lib/diretoria/money";

/** Do dinheiro que já entrou ao que ainda falta medir, do azul mais forte ao cinza. */
const PARTS = [
  { key: "receivedCents", label: "Recebido", color: "#1e40af" },
  { key: "toReceiveCents", label: "Aprovado, a receber", color: "#3b82f6" },
  { key: "awaitingApprovalCents", label: "Medido, aguardando aprovação", color: "#93c5fd" },
  { key: "directBilledCents", label: "Faturado direto ao cliente", color: "#94a3b8" },
  { key: "toMeasureCents", label: "Falta medir", color: "#e2e8f0" },
] as const satisfies { key: keyof MoneyTotals; label: string; color: string }[];

/** Contratos e medições de todas as obras: quanto virou dinheiro e quanto falta. */
export function MoneyCard({ totals }: { totals: MoneyTotals | undefined }) {
  return (
    <section className={`${cardCls} p-6`}>
      <DashboardCardTitle
        title="Contratos e medições"
        action={
          <Link
            to="/engenharia/medicoes"
            className="text-sm font-medium text-primary hover:underline"
          >
            Ver por obra
          </Link>
        }
      />
      {totals === undefined ? (
        <Skeleton className="mt-4 h-40" />
      ) : totals.contractCents === 0 ? (
        <p className="py-10 text-center text-sm text-slate-500">
          Nenhum contrato com valor cadastrado.
        </p>
      ) : (
        <>
          <p className="mt-4 text-2xl font-semibold text-slate-900 tabular-nums">
            {formatCurrency(totals.contractCents)}
          </p>
          <p className="text-xs text-slate-500">contratado em todas as obras</p>
          <div className="mt-4 flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden>
            {PARTS.filter((part) => totals[part.key] > 0).map((part) => (
              <span
                key={part.key}
                style={{ flexGrow: totals[part.key], backgroundColor: part.color }}
              />
            ))}
          </div>
          <dl className="mt-4 space-y-2 text-sm">
            {PARTS.map((part) => (
              <div key={part.key} className="flex items-center gap-2.5">
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: part.color }}
                />
                <dt className="min-w-0 flex-1 text-slate-600">{part.label}</dt>
                <dd className="font-medium text-slate-900 tabular-nums">
                  {formatCurrency(totals[part.key])}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </section>
  );
}
