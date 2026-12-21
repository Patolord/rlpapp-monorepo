import { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

type Metrics = FunctionReturnType<typeof api.whatsapp.getMetrics> | null;

const PARTIAL_HINT =
  "Contagem parcial: há mais conversas abertas do que as analisadas (as mais recentes).";

export function MetricsBar({ metrics }: { metrics: Metrics }) {
  const available = metrics !== null && metrics.configured && metrics.message === null;
  const unavailableHint = metrics?.message ?? undefined;
  const partial = available && metrics.partial;
  const count = (value: number | undefined, capped: boolean) => {
    if (!available || value === undefined) return "—";
    return capped ? `${value}+` : String(value);
  };
  const items = [
    { label: "Abertas", value: count(metrics?.openCount, false), capped: false },
    {
      label: "Aguardando retorno",
      value: count(metrics?.waitingCount, partial),
      capped: partial,
    },
    { label: "Pendentes", value: count(metrics?.pendingCount, false), capped: false },
  ];

  return (
    <div className="flex flex-wrap gap-2">
      {items.map((item) => (
        <div
          key={item.label}
          title={!available ? unavailableHint : item.capped ? PARTIAL_HINT : undefined}
          className="min-w-[7.5rem] rounded-lg border border-slate-200 bg-[#f7f8fc] px-3 py-2"
        >
          <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
            {item.label}
          </p>
          <p className="text-lg font-semibold tabular-nums text-slate-900">{item.value}</p>
        </div>
      ))}
      {available
        ? metrics.byInbox.map((inbox) => (
            <div
              key={inbox.inboxId}
              title={partial ? PARTIAL_HINT : undefined}
              className="min-w-[9rem] rounded-lg border border-slate-200 bg-white px-3 py-2"
            >
              <p className="truncate text-[11px] font-medium uppercase tracking-wide text-slate-500">
                {inbox.inboxName}
              </p>
              <p className="text-sm font-semibold tabular-nums text-slate-900">
                {inbox.openCount}
                {partial ? "+" : ""} {inbox.openCount === 1 && !partial ? "aberta" : "abertas"}
                {inbox.waitingCount > 0
                  ? ` · ${inbox.waitingCount}${partial ? "+" : ""} aguardando`
                  : ""}
              </p>
            </div>
          ))
        : null}
      {metrics?.configured && metrics.message ? (
        <p className="self-center text-xs text-rose-700">Indicadores indisponíveis.</p>
      ) : null}
    </div>
  );
}
