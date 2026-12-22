import { Link } from "@tanstack/react-router";
import { CheckCircle2, ChevronRight } from "lucide-react";

import { DashboardCardTitle, cardCls } from "@/components/dashboard/dashboard-card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export type AttentionItem = {
  key: string;
  /** O número que chama a atenção ("3", "R$ 42 mil"). */
  value: string;
  label: string;
  urgent?: boolean;
  to: string;
  search?: Record<string, string>;
};

/** O que espera uma ação de quem está olhando; cada linha leva à tela que resolve. */
export function AttentionCard({
  title,
  items,
  loading,
}: {
  title: string;
  items: AttentionItem[];
  loading: boolean;
}) {
  return (
    <section className={`${cardCls} p-6`}>
      <DashboardCardTitle title={title} />
      {loading ? (
        <div className="mt-4 space-y-3">
          <Skeleton className="h-9" />
          <Skeleton className="h-9" />
          <Skeleton className="h-9" />
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center">
          <CheckCircle2 className="size-8 text-slate-300" />
          <p className="text-sm text-slate-500">Nada esperando por você.</p>
        </div>
      ) : (
        <ul className="mt-2 divide-y divide-slate-100">
          {items.map((item) => (
            <li key={item.key}>
              <Link
                to={item.to}
                search={item.search}
                className="group flex items-center gap-3 rounded-md py-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span
                  className={cn(
                    "min-w-8 text-lg font-semibold tabular-nums",
                    item.urgent ? "text-red-600" : "text-slate-900"
                  )}
                >
                  {item.value}
                </span>
                <span className="min-w-0 flex-1 text-sm text-slate-600">{item.label}</span>
                <ChevronRight className="size-4 shrink-0 text-slate-300 group-hover:text-slate-500" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
