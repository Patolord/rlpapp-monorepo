import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { foldName } from "../lib/text";

/**
 * One folder of the takeoff's files (Plantas, Documentos, Notas): a header that folds it, its
 * count, and an add button; the rows below. While a filter is typed the folder stays open.
 */
export function FilesFolder({
  label,
  count,
  filtering,
  addLabel,
  onAdd,
  addDisabled,
  empty,
  children,
}: {
  label: string;
  count: number;
  filtering: boolean;
  /** Tooltip of the add button; no button without `onAdd`. */
  addLabel?: string;
  onAdd?: () => void;
  addDisabled?: boolean;
  /** Shown in an empty folder (not while filtering). */
  empty?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const shown = open || filtering;
  if (filtering && count === 0) return null;
  return (
    <div className="mb-1">
      <div className="group flex h-7 items-center gap-1 pr-1">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={shown}
          className="flex min-w-0 flex-1 items-center gap-1 rounded px-1 py-0.5 text-[11px] font-medium uppercase tracking-wider text-neutral-400 hover:text-neutral-200"
        >
          {shown ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span className="truncate">{label}</span>
          <span className="font-mono text-[10px] font-normal text-neutral-500">{count}</span>
        </button>
        {onAdd && (
          <button
            type="button"
            onClick={() => {
              // what is added shows up in the folder, so a folded one opens
              setOpen(true);
              onAdd();
            }}
            disabled={addDisabled}
            title={addLabel}
            aria-label={addLabel}
            className="shrink-0 rounded p-0.5 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-100 disabled:opacity-40"
          >
            <Plus size={14} />
          </button>
        )}
      </div>
      {shown && (
        <>
          {count === 0 && !filtering && empty && (
            <p className="px-6 pb-1 text-[11px] leading-snug text-neutral-500">{empty}</p>
          )}
          {/* an empty folder still shows what it is given, as the editor of a first note */}
          <ul className="flex flex-col">{children}</ul>
        </>
      )}
    </div>
  );
}

/** Whether a file's name holds what is typed in the filter (folded with `foldName`). */
export const matchesFilter = (name: string, foldedFilter: string): boolean =>
  !foldedFilter || foldName(name).includes(foldedFilter);
