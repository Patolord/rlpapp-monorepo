import clsx from "clsx";
import { AlertTriangle, Check, PencilLine } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import {
  isLongPlanSummary,
  type PlanInventoryRow,
  type PlanOverview,
  pageRanges,
  pagesByScale,
  planOverview,
} from "../lib/agent/planOverview";
import { MAX_PLAN_FEEDBACK } from "../lib/agent/workflow";
import { useStore } from "../store";
import { AiInventoryOriginButton } from "./AiInventoryOriginButton";

/** Inventory rows shown before "ver todas": the ones nothing accounts for always come first. */
const ROWS_SHOWN = 8;

const WHY_NOT_TIED: Record<"untied" | "line_gone" | "kit_gone", string> = {
  untied: "Sem linha, kit ou nota",
  line_gone: "A linha foi removida do orçamento",
  kit_gone: "O kit não está no catálogo",
};

const qty = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-[10px] font-medium uppercase tracking-wider text-neutral-500">{title}</h3>
      {children}
    </section>
  );
}

function ScaleRows({ drawings }: { drawings: PlanOverview["drawings"] }) {
  if (drawings.length === 0) return <p className="text-neutral-400">Nenhuma prancha aberta.</p>;
  return (
    <ul className="flex flex-col gap-0.5">
      {drawings.map((d) => {
        const groups = pagesByScale(d);
        return (
          <li key={d.id} className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate text-neutral-300" title={d.name}>
              {d.name}
            </span>
            <span className="shrink-0 text-right">
              {groups.map((g) => (
                <span key={g.scale} className="ml-1.5 font-mono text-neutral-100">
                  {g.scale}
                  <span className="font-sans text-neutral-500"> p. {g.pages}</span>
                </span>
              ))}
              {d.unscaled.length > 0 && (
                // with no page calibrated the drawing cannot be quantified; a page left out
                // beside calibrated ones is usually a cover sheet, so it is only noted
                <span
                  className={clsx(
                    "ml-1.5",
                    groups.length === 0 ? "font-medium text-amber-800" : "text-neutral-500",
                  )}
                >
                  {groups.length === 0 ? "sem escala" : `sem escala p. ${pageRanges(d.unscaled)}`}
                </span>
              )}
              {groups.length === 0 && d.unscaled.length === 0 && (
                <span className="font-medium text-amber-800">sem escala</span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function InventoryRow({ row }: { row: PlanInventoryRow }) {
  const { tie } = row;
  // the entry itself, for where on the sheet it was read
  const entry = useStore((s) => s.project.aiWorkflow?.inventory.find((e) => e.id === row.id));
  return (
    <li
      className={clsx(
        "grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 border-l-2 py-1 pl-1.5",
        row.flagged ? "border-amber-500 bg-amber-500/10" : "border-transparent",
      )}
    >
      <span className="line-clamp-2 leading-snug text-neutral-200" title={row.source}>
        {row.source}
      </span>
      <span className="flex items-start justify-end gap-1 text-right font-mono text-neutral-100">
        {entry && <AiInventoryOriginButton entry={entry} compact />}
        {row.quantity !== undefined ? qty(row.quantity) : "—"}
      </span>
      <span className="col-span-2 min-w-0 leading-snug">
        {tie.kind === "item" ? (
          <span className="text-neutral-400">
            <span aria-hidden="true">→ </span>
            {tie.name}
            {tie.discipline && <span className="text-neutral-500"> · {tie.discipline}</span>}
          </span>
        ) : tie.kind === "kit" ? (
          <span className="text-violet-800">
            <span aria-hidden="true">→ </span>Kit: {tie.name}
          </span>
        ) : tie.kind === "none" ? (
          <span className="flex items-center gap-1 font-medium text-amber-800">
            <AlertTriangle size={11} className="shrink-0" />
            {WHY_NOT_TIED[tie.why]}
          </span>
        ) : null}
        {row.note && (
          <span className="block italic text-neutral-400">
            {tie.kind === "note" ? "Fora da marcação: " : "Nota: "}
            {row.note}
          </span>
        )}
      </span>
    </li>
  );
}

/**
 * The checkpoint of a pass: the plan as the agent tells it (its summary) and as the takeoff
 * holds it (scales, locations, disciplines, the inventory with what quantifies each entry), and
 * the user's two answers: approve it, or send it back with what to change. `canRun` says the
 * agent can run now; sending the plan back starts a run, approving does not need one.
 */
export function AgentPlanCard({ canRun }: { canRun: boolean }) {
  const project = useStore((s) => s.project);
  const kits = useStore((s) => s.catalog.kits);
  const plan = useMemo(() => planOverview(project, kits), [project, kits]);
  const [showAll, setShowAll] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [feedback, setFeedback] = useState("");
  const { approveAgentPlan, requestAgentPlanRevision } = useStore.getState();

  // an external agent (MCP) is answered in its own conversation, not by a built-in run
  const builtin = project.aiWorkflow?.checkpoint?.requestedBy === "builtin";
  const { counts } = plan;
  const rows = showAll ? plan.inventory : plan.inventory.slice(0, ROWS_SHOWN);
  const noRegion = plan.locations.filter((l) => l.regions === 0).length;
  const canSubmit = canRun && feedback.trim().length > 0;
  // the structured plan below is what gets scanned: a long summary opens on request
  const longSummary = isLongPlanSummary(plan.summary);

  const submit = () => {
    if (!canSubmit) return;
    void requestAgentPlanRevision(feedback);
  };

  return (
    <section
      aria-label="Plano do agente"
      className="flex max-h-[55vh] min-h-0 shrink-0 flex-col gap-1.5 border-t border-violet-300 bg-violet-500/10 px-3 py-2 text-[11px]"
    >
      <header className="flex flex-col gap-0.5">
        <h2 className="font-medium text-violet-800">
          Plano do agente: aprove antes de ele marcar as quantidades
        </h2>
        <p className="text-neutral-400">
          {plural(counts.locations, "local", "locais")} ·{" "}
          {plural(counts.disciplines, "disciplina", "disciplinas")} ·{" "}
          {plural(counts.inventory, "linha no inventário", "linhas no inventário")}
          {counts.notes > 0 && ` (${counts.notes} fora da marcação)`}
        </p>
        {counts.flagged > 0 && (
          <p className="flex items-start gap-1 font-medium text-amber-800">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            {counts.flagged === 1
              ? "1 linha do inventário não tem o que a quantifique nem nota que explique."
              : `${counts.flagged} linhas do inventário não têm o que as quantifique nem nota que explique.`}
          </p>
        )}
      </header>

      <div className="select-text flex min-h-0 flex-col gap-2 overflow-y-auto rounded border border-violet-300/60 bg-neutral-950/60 px-2 py-1.5">
        {plan.summary && (
          <Section title="Resumo do agente">
            <p
              className={clsx(
                "cursor-text whitespace-pre-wrap leading-snug text-neutral-200",
                longSummary && !summaryOpen && "line-clamp-6",
              )}
            >
              {plan.summary}
            </p>
            {longSummary && (
              <button
                type="button"
                onClick={() => setSummaryOpen((v) => !v)}
                className="select-none self-start rounded px-1 py-0.5 font-medium text-violet-700 hover:bg-violet-500/15"
              >
                {summaryOpen ? "Recolher o resumo" : "Ler o resumo inteiro"}
              </button>
            )}
          </Section>
        )}

        <Section title="Escalas">
          <ScaleRows drawings={plan.drawings} />
        </Section>

        <Section title={`Locais (${counts.locations})`}>
          <p className="leading-snug text-neutral-200">
            {plan.locations.map((l, i) => (
              <span key={l.id}>
                {i > 0 && <span className="text-neutral-500"> · </span>}
                <span className={clsx(l.regions === 0 && "text-amber-800")}>{l.name}</span>
              </span>
            ))}
          </p>
          {noRegion > 0 && (
            <p className="text-amber-800">
              {noRegion === 1
                ? "1 local ainda sem região desenhada."
                : `${noRegion} locais ainda sem região desenhada.`}
            </p>
          )}
        </Section>

        <Section title={`Disciplinas (${counts.disciplines})`}>
          {plan.disciplines.length === 0 ? (
            <p className="text-neutral-400">
              Nenhuma linha criada ainda: as linhas vêm dos kits quando os trechos forem marcados.
            </p>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {plan.disciplines.map((d) => (
                <li key={d.name} className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-neutral-200">{d.name}</span>
                  <span className="shrink-0 text-neutral-500">
                    {plural(d.items, "linha", "linhas")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title={`Inventário (${counts.inventory})`}>
          <ul className="flex flex-col divide-y divide-neutral-800">
            {rows.map((row) => (
              <InventoryRow key={row.id} row={row} />
            ))}
          </ul>
          {plan.inventory.length > ROWS_SHOWN && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="select-none self-start rounded px-1 py-0.5 font-medium text-violet-700 hover:bg-violet-500/15"
            >
              {showAll
                ? "Mostrar menos"
                : `Ver todas as ${plan.inventory.length} linhas do inventário`}
            </button>
          )}
        </Section>
      </div>

      {adjusting ? (
        <div className="flex flex-col gap-1.5">
          <textarea
            // the field opens because the user asked to type in it
            autoFocus
            rows={3}
            value={feedback}
            maxLength={MAX_PLAN_FEEDBACK}
            aria-label="Ajustes no plano"
            onChange={(e) => setFeedback(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
              if (e.key === "Escape") setAdjusting(false);
            }}
            placeholder="O que precisa mudar? Ex.: a escala da prancha 2 é 1:75; falta o térreo. (Enter envia)"
            className="max-h-32 min-h-[3.5rem] resize-none rounded-md border border-violet-300 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100 placeholder:text-neutral-500 focus:border-violet-500/60 focus:outline-none"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 text-neutral-400">
              {canRun
                ? "O agente refaz o plano e pede a sua aprovação de novo."
                : "O agente não pode rodar agora."}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setAdjusting(false)}
                className="rounded px-2 py-1 font-medium text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!canSubmit}
                onClick={submit}
                className="flex items-center gap-1 rounded bg-violet-600 px-2 py-1 font-medium text-white hover:bg-violet-700 disabled:bg-neutral-800 disabled:text-neutral-500"
              >
                <PencilLine size={12} />
                Enviar ajustes
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          {builtin ? (
            <button
              type="button"
              onClick={() => setAdjusting(true)}
              title="Devolver o plano ao agente com o que precisa mudar"
              className="flex shrink-0 items-center gap-1 rounded px-2 py-1 font-medium text-violet-700 ring-1 ring-violet-400/60 hover:bg-violet-500/15"
            >
              <PencilLine size={12} />
              Pedir ajustes
            </button>
          ) : (
            <span className="min-w-0 text-neutral-400">Para corrigir, responda ao agente.</span>
          )}
          <button
            type="button"
            onClick={approveAgentPlan}
            className="flex shrink-0 items-center gap-1 rounded bg-violet-600 px-2 py-1 font-medium text-white hover:bg-violet-700"
          >
            <Check size={12} />
            Aprovar plano
          </button>
        </div>
      )}
    </section>
  );
}
