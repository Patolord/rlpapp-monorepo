import clsx from "clsx";
import { Check } from "lucide-react";
import { useMemo } from "react";
import { markingProgress, markingUnits } from "../lib/agent/markingUnits";
import type { WorkflowPhase } from "../lib/agent/workflow";
import type { Project } from "../lib/types";

/**
 * The units of the marking under the phases of the pass, one compact line: each discipline done,
 * under way (with how many of its inventory entries are covered) or not started. Read off the
 * takeoff with the function the pass itself uses (lib/agent/markingUnits.ts), so the line shows
 * what the next step of the pass will see. Nothing before the plan is approved: until then the
 * lines, and so the units, are still being decided.
 */
export function AgentMarkingUnits({ project, phase }: { project: Project; phase: WorkflowPhase }) {
  const steps = useMemo(
    () =>
      phase === "marking" || phase === "checking" ? markingProgress(markingUnits(project)) : [],
    [project, phase],
  );
  if (steps.length === 0) return null;
  return (
    <ol
      aria-label="Unidades da marcação"
      className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-neutral-500"
    >
      {steps.map((step, i) => (
        <li
          key={step.id}
          title={step.detail}
          aria-label={step.detail}
          aria-current={step.status === "progress" ? "step" : undefined}
          className="flex min-w-0 items-center gap-0.5"
        >
          {i > 0 && (
            <span aria-hidden className="pr-1 text-neutral-600">
              ·
            </span>
          )}
          <span
            className={clsx(
              "max-w-[9rem] truncate",
              step.status === "done"
                ? "text-emerald-600"
                : step.status === "progress"
                  ? "font-semibold text-violet-700"
                  : "text-neutral-500",
            )}
          >
            {step.label}
          </span>
          {step.status === "done" && <Check size={10} className="shrink-0 text-emerald-600" />}
          {step.status === "progress" && (
            <span className="shrink-0 tabular-nums text-violet-700">
              {step.covered}/{step.entries}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}
