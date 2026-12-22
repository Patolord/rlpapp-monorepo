import { Link } from "@tanstack/react-router";

import { cardCls } from "@/components/dashboard/dashboard-card";
import { cn } from "@/lib/utils";

export type Kpi = {
  key: string;
  label: string;
  /** `null` enquanto carrega. */
  value: string | null;
  detail: string;
  urgent?: boolean;
  to: string;
};

/** Os números do dia, cada um com o link para a tela que o explica. */
export function KpiStrip({ kpis }: { kpis: Kpi[] }) {
  return (
    <div
      className={cn(
        cardCls,
        "grid grid-cols-2 gap-px overflow-hidden bg-slate-100 lg:flex lg:*:flex-1"
      )}
    >
      {kpis.map((kpi) => (
        <Link
          key={kpi.key}
          to={kpi.to}
          className="bg-white px-4 py-5 transition-colors hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none sm:px-6"
        >
          <p className="text-sm font-medium text-slate-600">{kpi.label}</p>
          <p className="mt-2 text-2xl leading-none whitespace-nowrap sm:text-[30px] font-semibold text-slate-900 tabular-nums">
            {kpi.value ?? <span className="text-slate-300">–</span>}
          </p>
          <p className={cn("mt-2 text-xs", kpi.urgent ? "font-medium text-red-600" : "text-slate-500")}>
            {kpi.detail}
          </p>
        </Link>
      ))}
    </div>
  );
}
