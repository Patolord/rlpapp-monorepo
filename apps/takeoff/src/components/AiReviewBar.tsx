import { Check, ChevronLeft, ChevronRight, ListChecks, Sparkles, Trash2 } from "lucide-react";
import { useMemo } from "react";
import { aiStats, pendingAiIds } from "../lib/aiReview";
import { buildAiReviewPlan } from "../lib/aiReviewPlan";
import { useStore } from "../store";
import { focusAiTarget } from "./AiReviewFocus";
import { Button } from "./ui";

/**
 * A line for the dialogs that take the budget out of the app (the sheet, the send to the company
 * app): suggestions nobody reviewed are in its quantities like any other marking, so say so.
 */
export function AiPendingNotice({ className }: { className?: string }) {
  const pending = useStore((s) => aiStats(s.project).pending);
  if (pending === 0) return null;
  return (
    <p className={`whitespace-normal text-amber-300 ${className ?? ""}`}>
      {pending === 1
        ? "Há 1 sugestão da IA ainda sem revisão neste takeoff. Ela entra nas quantidades como está."
        : `Há ${pending} sugestões da IA ainda sem revisão neste takeoff. Elas entram nas quantidades como estão.`}
    </p>
  );
}

/**
 * Floating bar shown while AI suggestions wait for review: opens the structured per-location
 * review panel, lets the user step local by local right from the top bar, or accept/discard the
 * current canvas selection or all suggestions at once.
 */
export function AiReviewBar() {
  const project = useStore((s) => s.project);
  const catalog = useStore((s) => s.catalog);
  const selection = useStore((s) => s.selection);
  const similarPreview = useStore((s) => s.similarPreview);
  const reviewOpen = useStore((s) => s.aiReviewOpen);
  const sectionKey = useStore((s) => s.aiReviewSectionKey);
  const { acceptAiSuggestions, rejectAiSuggestions, setAiReviewOpen, setAiReviewSectionKey } =
    useStore.getState();

  const info = useMemo(() => {
    const stats = aiStats(project);
    const plan = buildAiReviewPlan(project, catalog);
    const pending = new Set(pendingAiIds(project));
    return { stats, plan, selected: selection.filter((id) => pending.has(id)) };
  }, [project, catalog, selection]);

  // the "localizar semelhantes" preview uses the same spot and needs an answer first
  if (info.stats.pending === 0 || similarPreview) return null;
  const { stats, plan, selected } = info;
  const reviewed = stats.accepted + stats.edited + stats.rejected;

  const activeIdx =
    sectionKey !== null
      ? Math.max(
          0,
          plan.sections.findIndex((s) => s.key === sectionKey),
        )
      : 0;
  const activeSection = plan.sections[activeIdx] ?? null;

  const jumpToSection = (delta: -1 | 1) => {
    if (plan.sections.length === 0) return;
    const nextIdx = (activeIdx + delta + plan.sections.length) % plan.sections.length;
    const target = plan.sections[nextIdx];
    if (!reviewOpen) setAiReviewOpen(true);
    setAiReviewSectionKey(target.key);
    focusAiTarget(target.focusTarget);
  };

  return (
    <div className="enter-drop absolute left-1/2 top-3 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-x-2 gap-y-1.5 whitespace-nowrap rounded-lg border border-violet-400 bg-neutral-900 px-3 py-2 text-xs shadow-xl">
      <span
        className="flex items-center gap-1.5 font-medium text-violet-700"
        title={
          reviewed > 0
            ? `Já revisadas neste takeoff: ${stats.accepted} aceitas, ${stats.edited} corrigidas, ${stats.rejected} descartadas`
            : "Marcações feitas pelo agente de IA, à espera da sua revisão"
        }
      >
        <Sparkles size={14} className="text-violet-600" />
        {stats.pending} {stats.pending === 1 ? "sugestão da IA" : "sugestões da IA"}
        <span className="font-normal text-neutral-500">
          · {plan.sections.length} {plan.sections.length === 1 ? "local" : "locais"}
        </span>
      </span>

      {selected.length > 0 ? (
        <>
          <Button variant="primary" onClick={() => acceptAiSuggestions(selected)}>
            <Check size={14} /> Aceitar seleção ({selected.length})
          </Button>
          <Button onClick={() => rejectAiSuggestions(selected)}>
            <Trash2 size={14} /> Descartar seleção
          </Button>
        </>
      ) : (
        <>
          <Button
            variant={reviewOpen ? undefined : "primary"}
            onClick={() => {
              const next = !reviewOpen;
              setAiReviewOpen(next);
              if (next && activeSection) {
                setAiReviewSectionKey(activeSection.key);
                focusAiTarget(activeSection.focusTarget);
              }
            }}
            title="Abre a revisão separada por local e por parte, com opções de ajustar ou remover cada item"
          >
            <ListChecks size={14} />
            {reviewOpen ? "Ocultar revisão" : "Revisar por local"}
          </Button>

          {plan.sections.length > 1 && activeSection && (
            <div className="flex items-center gap-0.5 rounded-md bg-neutral-950/70 px-1 py-0.5 ring-1 ring-neutral-800">
              <button
                type="button"
                onClick={() => jumpToSection(-1)}
                title="Local anterior"
                aria-label="Local anterior"
                className="rounded p-0.5 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
              >
                <ChevronLeft size={13} />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!reviewOpen) setAiReviewOpen(true);
                  setAiReviewSectionKey(activeSection.key);
                  focusAiTarget(activeSection.focusTarget);
                }}
                className="max-w-[9rem] truncate px-1 text-[11px] text-neutral-200 hover:text-neutral-100"
                title={`Focar ${activeSection.name}`}
              >
                {activeIdx + 1}/{plan.sections.length} · {activeSection.name}
              </button>
              <button
                type="button"
                onClick={() => jumpToSection(1)}
                title="Próximo local"
                aria-label="Próximo local"
                className="rounded p-0.5 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
              >
                <ChevronRight size={13} />
              </button>
            </div>
          )}

          <Button
            onClick={() => acceptAiSuggestions()}
            title="Aceita todas as sugestões pendentes do takeoff, em todas as plantas"
          >
            <Check size={14} /> Aceitar todas
          </Button>
          <Button
            onClick={() => rejectAiSuggestions()}
            title="Apaga todas as sugestões pendentes do takeoff (Ctrl+Z desfaz)"
          >
            <Trash2 size={14} /> Descartar todas
          </Button>
        </>
      )}
    </div>
  );
}
