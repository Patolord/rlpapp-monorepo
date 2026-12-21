import { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

type Metrics = FunctionReturnType<typeof api.whatsapp.getMetrics> | null;

export function MetricsBar({ metrics }: { metrics: Metrics }) {
  const items = [
    { label: "Abertas", value: metrics?.openCount ?? "—" },
    { label: "Aguardando retorno", value: metrics?.waitingCount ?? "—" },
    { label: "Pendentes", value: metrics?.pendingCount ?? "—" },
  ];

  return (
    <div className="flex flex-wrap gap-2">
      {items.map((item) => (
        <div
          key={item.label}
          className="min-w-[7.5rem] rounded-lg border border-slate-200 bg-[#f7f8fc] px-3 py-2"
        >
          <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
            {item.label}
          </p>
          <p className="text-lg font-semibold tabular-nums text-slate-900">{item.value}</p>
        </div>
      ))}
      {(metrics?.byInbox ?? []).map((inbox) => (
        <div
          key={inbox.inboxId}
          className="min-w-[9rem] rounded-lg border border-slate-200 bg-white px-3 py-2"
        >
          <p className="truncate text-[11px] font-medium uppercase tracking-wide text-slate-500">
            {inbox.inboxName}
          </p>
          <p className="text-sm font-semibold tabular-nums text-slate-900">
            {inbox.openCount} {inbox.openCount === 1 ? "aberta" : "abertas"}
            {inbox.waitingCount > 0 ? ` · ${inbox.waitingCount} aguardando` : ""}
          </p>
        </div>
      ))}
    </div>
  );
}
