import { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

import { cn } from "@/lib/utils";

export type Metrics = FunctionReturnType<typeof api.whatsapp.getMetrics> | null;

const PARTIAL_HINT =
  "Contagem parcial: há mais conversas abertas do que as analisadas (as mais recentes).";

function availability(metrics: Metrics) {
  const available = metrics !== null && metrics.configured && metrics.message === null;
  return { available, partial: available && metrics.partial };
}

/** Números do topo da lista: abertas, aguardando retorno e pendentes. */
export function MetricsStrip({ metrics }: { metrics: Metrics }) {
  const { available, partial } = availability(metrics);
  const unavailableHint = metrics?.message ?? "Indicadores indisponíveis.";
  const count = (value: number | undefined, capped: boolean) => {
    if (!available || value === undefined) return "—";
    return capped ? `${value}+` : String(value);
  };
  const items = [
    {
      label: metrics?.openCount === 1 ? "aberta" : "abertas",
      value: count(metrics?.openCount, false),
    },
    {
      label: "aguardando retorno",
      value: count(metrics?.waitingCount, partial),
      accent: true,
    },
    {
      label: metrics?.pendingCount === 1 ? "pendente" : "pendentes",
      value: count(metrics?.pendingCount, false),
    },
  ];
  return (
    <dl
      title={!available ? unavailableHint : partial ? PARTIAL_HINT : undefined}
      className="flex shrink-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 border-y border-[#e9edf2] px-4 py-1.5 text-[12.5px] text-slate-500"
    >
      {items.map((item) => (
        <div key={item.label} className="flex items-baseline gap-1">
          <dd
            className={cn(
              "order-first font-semibold tabular-nums text-slate-900",
              item.accent && available && (metrics?.waitingCount ?? 0) > 0 && "text-amber-700"
            )}
          >
            {item.value}
          </dd>
          <dt>{item.label}</dt>
        </div>
      ))}
    </dl>
  );
}

/** Abertas e aguardando de cada linha, na tela sem conversa aberta. */
export function InboxBreakdown({ metrics }: { metrics: Metrics }) {
  const { available, partial } = availability(metrics);
  if (!available || !metrics || metrics.byInbox.length === 0) return null;
  const plus = partial ? "+" : "";
  return (
    <ul className="grid w-full max-w-xl gap-2 sm:grid-cols-2">
      {metrics.byInbox.map((inbox) => (
        <li
          key={inbox.inboxId}
          title={partial ? PARTIAL_HINT : undefined}
          className="rounded-xl bg-white px-4 py-3 text-left shadow-[0_1px_0.5px_rgba(11,20,26,0.13)]"
        >
          <p className="truncate text-[13px] font-medium text-slate-700">{inbox.inboxName}</p>
          <p className="mt-0.5 text-sm text-slate-500">
            <span className="font-semibold tabular-nums text-slate-900">
              {inbox.openCount}
              {plus}
            </span>{" "}
            {inbox.openCount === 1 && !partial ? "aberta" : "abertas"}
            {inbox.waitingCount > 0 ? (
              <>
                {" · "}
                <span className="font-semibold tabular-nums text-amber-700">
                  {inbox.waitingCount}
                  {plus}
                </span>{" "}
                aguardando
              </>
            ) : null}
          </p>
        </li>
      ))}
    </ul>
  );
}
