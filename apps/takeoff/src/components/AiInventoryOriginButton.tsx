import clsx from "clsx";
import { Crosshair } from "lucide-react";
import type { AiInventoryEntry } from "../lib/types";
import { useStore } from "../store";
import { hasInventoryOrigin, showInventoryOrigin } from "./AiInventoryFocus";

/**
 * "Ver na planta" for one entry of the agent's inventory: opens the drawing and page where the
 * agent read it and frames the region. Renders nothing for an entry with no origin recorded, or
 * whose drawing left the takeoff, so a list can place it on every row. With `compact` it is only
 * the icon, for a dense row.
 */
export function AiInventoryOriginButton({
  entry,
  compact = false,
  className,
}: {
  entry: AiInventoryEntry;
  compact?: boolean;
  className?: string;
}) {
  const known = useStore((s) => hasInventoryOrigin(s.project, entry));
  if (!known) return null;
  const page = (entry.origin?.page ?? 0) + 1;
  return (
    <button
      type="button"
      onClick={() => void showInventoryOrigin(entry)}
      title={`Ver na planta onde a IA leu este item (página ${page})`}
      aria-label={`Ver na planta: ${entry.source}`}
      className={clsx(
        "inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100",
        className,
      )}
    >
      <Crosshair size={12} />
      {!compact && <span>Ver na planta</span>}
    </button>
  );
}
