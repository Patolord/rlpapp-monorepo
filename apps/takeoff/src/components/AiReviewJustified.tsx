import { AlertCircle } from "lucide-react";
import { useMemo } from "react";
import { justifiedGapRows } from "../lib/agent/closing";
import type { CatalogStore } from "../lib/catalog";
import type { Project } from "../lib/types";

/**
 * What the agent left open when it closed its pass, and why: the gaps of its final check that
 * it justified instead of fixing (finish_check). Shown in the review of its suggestions, so the
 * person deciding what to accept reads each reason next to the work it is about. A gap drops
 * out of the list once it no longer stands on the takeoff.
 */
export function AiReviewJustified({
  project,
  catalog,
}: {
  project: Project;
  catalog: CatalogStore;
}) {
  const rows = useMemo(() => justifiedGapRows(project, catalog), [project, catalog]);
  if (rows.length === 0) return null;
  return (
    <details open className="border-t border-neutral-800 bg-amber-500/10 px-3 py-2">
      <summary className="flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-amber-400">
        <AlertCircle size={12} className="shrink-0" />
        Pendências justificadas pelo agente ({rows.length})
      </summary>
      <ul className="mt-1.5 flex max-h-36 flex-col gap-1.5 overflow-y-auto">
        {rows.map((row) => (
          <li key={row.key} className="whitespace-normal text-[11px] leading-snug">
            <span className="font-medium text-neutral-100">{row.title}</span>
            {row.detail && <span className="text-neutral-400"> · {row.detail}</span>}
            <p className="text-neutral-300">{row.reason}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}
