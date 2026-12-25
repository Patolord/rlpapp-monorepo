import clsx from "clsx";
import {
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  Pencil,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { aiStats } from "../lib/aiReview";
import {
  type AiReviewSection,
  buildAiReviewPlan,
  PROJECT_REVIEW_SECTION_KEY,
} from "../lib/aiReviewPlan";
import { itemSheets } from "../lib/quantities";
import { DISCIPLINE_SUGGESTIONS } from "../lib/types";
import { useStore } from "../store";
import { AgentQuestions } from "./AgentQuestions";
import { focusAiTarget } from "./AiReviewFocus";
import { AiReviewJustified } from "./AiReviewJustified";
import { AiReviewPartCard } from "./AiReviewPartCard";
import { AiReviewProposalCard } from "./AiReviewProposalCard";
import { Button } from "./ui";

/**
 * Interactive side drawer over the canvas for reviewing AI suggestions step by step:
 * separates pending changes by location ("Local"), lets the user isolate one local at a
 * time on the drawing, breaks each local down into reviewable parts (outline, items, kits,
 * ducts, VRF), and offers quick inline adjustments or removals before accepting.
 */
export function AiReviewPanel() {
  const open = useStore((s) => s.aiReviewOpen);
  const isolate = useStore((s) => s.aiReviewIsolate);
  const sectionKey = useStore((s) => s.aiReviewSectionKey);
  const project = useStore((s) => s.project);
  const catalog = useStore((s) => s.catalog);
  const similarPreview = useStore((s) => s.similarPreview);
  const {
    setAiReviewOpen,
    setAiReviewIsolate,
    setAiReviewSectionKey,
    acceptAiSuggestions,
    rejectAiSuggestions,
    updateLocation,
  } = useStore.getState();

  const plan = useMemo(
    () => (open && !similarPreview ? buildAiReviewPlan(project, catalog) : null),
    [open, similarPreview, project, catalog],
  );
  const stats = useMemo(
    () => (open && !similarPreview ? aiStats(project) : null),
    [open, similarPreview, project],
  );
  const disciplineOptions = useMemo(
    () =>
      open && !similarPreview
        ? Array.from(
            new Set([...[...itemSheets(project).values()].flat(), ...DISCIPLINE_SUGGESTIONS]),
          )
        : [],
    [open, similarPreview, project],
  );

  const activeIndex = useMemo(() => {
    if (!plan || plan.sections.length === 0) return -1;
    if (sectionKey !== null) {
      const idx = plan.sections.findIndex((s) => s.key === sectionKey);
      if (idx >= 0) return idx;
    }
    return 0;
  }, [plan, sectionKey]);

  const activeSection: AiReviewSection | null =
    plan && activeIndex >= 0 ? plan.sections[activeIndex] : null;

  const [renamingLocationId, setRenamingLocationId] = useState<string | null>(null);
  const [locationDraft, setLocationDraft] = useState("");
  const skipHeaderRenameRef = useRef(false);

  // Keep the store's active section key (and optional canvas isolation) synced to a valid section.
  useEffect(() => {
    if (!open || similarPreview) return;
    if (!activeSection) {
      if (sectionKey !== null) setAiReviewSectionKey(null);
      return;
    }
    if (sectionKey !== activeSection.key) {
      setAiReviewSectionKey(activeSection.key);
    }
  }, [open, similarPreview, activeSection, sectionKey, setAiReviewSectionKey]);

  if (!open || similarPreview || !plan || !stats || plan.totalPending === 0 || !activeSection) {
    return null;
  }

  const reviewed = stats.accepted + stats.edited + stats.rejected;
  const totalAll = reviewed + stats.pending;
  const progressPct = totalAll > 0 ? Math.round((reviewed / totalAll) * 100) : 0;

  const selectSection = (sec: AiReviewSection, shouldFocus = true) => {
    setRenamingLocationId(null);
    setAiReviewSectionKey(sec.key);
    if (shouldFocus) focusAiTarget(sec.focusTarget);
  };

  const stepSection = (delta: -1 | 1) => {
    if (plan.sections.length <= 1) return;
    const nextIdx = (activeIndex + delta + plan.sections.length) % plan.sections.length;
    selectSection(plan.sections[nextIdx], true);
  };

  const startRenameLocation = () => {
    if (!activeSection.locationId) return;
    setRenamingLocationId(activeSection.locationId);
    setLocationDraft(activeSection.name);
  };

  const commitRenameLocation = () => {
    if (skipHeaderRenameRef.current) {
      skipHeaderRenameRef.current = false;
      setRenamingLocationId(null);
      return;
    }
    if (!renamingLocationId) return;
    const clean = locationDraft.trim();
    if (clean && clean !== activeSection.name) {
      updateLocation(renamingLocationId, { name: clean });
    }
    setRenamingLocationId(null);
  };

  return (
    <aside
      aria-label="Revisão das sugestões da IA"
      className="enter-drop absolute bottom-16 left-3 top-14 z-20 flex w-[24.5rem] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-xl border border-violet-400 bg-neutral-900/95 text-xs text-neutral-100 shadow-2xl backdrop-blur-sm"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-neutral-800 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Sparkles size={14} className="shrink-0 text-violet-600" />
          <span className="truncate font-semibold">Revisar sugestões da IA</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setAiReviewIsolate(!isolate)}
            title={
              isolate
                ? "Mostrando o local em destaque na planta (clique para mostrar tudo)"
                : "Clique para destacar só o local ativo na planta"
            }
            className={clsx(
              "flex items-center gap-1 rounded px-1.5 py-1 text-[11px] ring-1 transition-colors",
              isolate
                ? "bg-violet-500/15 font-medium text-violet-800 ring-violet-400"
                : "bg-neutral-800 text-neutral-400 ring-neutral-700 hover:text-neutral-200",
            )}
          >
            {isolate ? <Eye size={12} /> : <EyeOff size={12} />}
            Isolar local
          </button>
          <button
            type="button"
            onClick={() => setAiReviewOpen(false)}
            title="Fechar painel de revisão"
            aria-label="Fechar painel de revisão"
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Progress bar */}
      <div className="border-b border-neutral-800 bg-neutral-800/50 px-3 py-1.5">
        <div className="flex items-center justify-between text-[11px] text-neutral-400">
          <span>
            <strong className="font-semibold text-violet-700">{stats.pending}</strong>{" "}
            {stats.pending === 1 ? "pendente" : "pendentes"} em{" "}
            <strong className="font-semibold text-neutral-100">{plan.sections.length}</strong>{" "}
            {plan.sections.length === 1 ? "local" : "locais"}
          </span>
          {reviewed > 0 && (
            <span className="font-mono text-[10px] text-neutral-400">
              {stats.accepted} aceit. · {stats.edited} corr. · {stats.rejected} desc.
            </span>
          )}
        </div>
        {totalAll > 0 && reviewed > 0 && (
          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-neutral-700">
            <div
              className="h-full rounded-full bg-violet-600 transition-all"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}
      </div>

      {/* Location pills strip */}
      <div className="flex gap-1.5 overflow-x-auto border-b border-neutral-800 px-2.5 py-2">
        {plan.sections.map((sec) => {
          const isActive = sec.key === activeSection.key;
          return (
            <button
              key={sec.key || "__unlocated__"}
              type="button"
              onClick={() => selectSection(sec, true)}
              className={clsx(
                "flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[11px] transition-colors ring-1",
                isActive
                  ? "bg-violet-500/15 font-medium text-violet-900 ring-violet-500"
                  : "bg-neutral-950 text-neutral-300 ring-neutral-700 hover:bg-neutral-800 hover:text-neutral-100",
              )}
              title={`${sec.name} — ${sec.pendingCount} sugestões pendentes`}
            >
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: sec.color }} />
              <span className="max-w-[9rem] truncate">{sec.name}</span>
              {sec.isNewLocation && (
                <span className="rounded bg-violet-500/20 px-1 text-[9px] font-semibold uppercase text-violet-800">
                  Novo
                </span>
              )}
              <span className="rounded bg-neutral-800 px-1 font-mono text-[10px] text-neutral-200">
                {sec.pendingCount}
              </span>
            </button>
          );
        })}
      </div>

      {/* Active local header & bulk local actions */}
      <div className="flex flex-col gap-2 border-b border-neutral-800 bg-neutral-900 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-neutral-700"
              style={{ background: activeSection.color }}
            />
            {renamingLocationId === activeSection.locationId && activeSection.locationId ? (
              <input
                autoFocus
                value={locationDraft}
                onChange={(e) => setLocationDraft(e.target.value)}
                onBlur={commitRenameLocation}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") {
                    skipHeaderRenameRef.current = true;
                    setRenamingLocationId(null);
                  }
                  e.stopPropagation();
                }}
                className="h-6 min-w-0 flex-1 rounded bg-neutral-950 px-1.5 text-xs font-medium text-neutral-100 outline-none ring-1 ring-violet-500"
              />
            ) : (
              <>
                <span className="truncate font-semibold text-neutral-100">
                  {activeSection.name}
                </span>
                {activeSection.isNewLocation && (
                  <span className="shrink-0 rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-800">
                    Novo local
                  </span>
                )}
                {activeSection.locationId && (
                  <button
                    type="button"
                    onClick={startRenameLocation}
                    title="Renomear local"
                    aria-label="Renomear local"
                    className="rounded p-0.5 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
                  >
                    <Pencil size={11} />
                  </button>
                )}
              </>
            )}
          </div>
          <span className="shrink-0 font-mono text-[10px] text-neutral-500">
            {activeIndex + 1}/{plan.sections.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {activeSection.focusTarget && (
            <Button
              onClick={() => focusAiTarget(activeSection.focusTarget)}
              title="Centralizar este local na planta"
            >
              <Crosshair size={13} /> Focar
            </Button>
          )}
          <Button
            variant="primary"
            onClick={() => acceptAiSuggestions(activeSection.ids)}
            title={
              activeSection.key === PROJECT_REVIEW_SECTION_KEY
                ? "Aceita todas as alterações pendentes desta seção"
                : "Aceita todas as partes pendentes deste local"
            }
          >
            <Check size={13} />{" "}
            {activeSection.key === PROJECT_REVIEW_SECTION_KEY ? "Aceitar seção" : "Aceitar local"} (
            {activeSection.pendingCount})
          </Button>
          <Button
            onClick={() => rejectAiSuggestions(activeSection.ids)}
            title={
              activeSection.key === PROJECT_REVIEW_SECTION_KEY
                ? "Descarta todas as propostas pendentes desta seção"
                : "Descarta todas as sugestões pendentes deste local (Ctrl+Z desfaz)"
            }
          >
            <Trash2 size={13} />{" "}
            {activeSection.key === PROJECT_REVIEW_SECTION_KEY
              ? "Descartar seção"
              : "Descartar local"}
          </Button>
        </div>
      </div>

      {/* Parts breakdown */}
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto bg-neutral-800/40 p-2.5">
        {activeSection.parts.map((part) =>
          part.kind === "proposal" ? (
            <AiReviewProposalCard key={`${activeSection.key}:${part.key}`} part={part} />
          ) : (
            <AiReviewPartCard
              key={`${activeSection.key}:${part.key}`}
              part={part}
              disciplineOptions={disciplineOptions}
            />
          ),
        )}
      </div>

      <AgentQuestions />
      <AiReviewJustified project={project} catalog={catalog} />

      {/* Footer: local stepper + global fallback actions */}
      <div className="flex items-center justify-between gap-2 border-t border-neutral-800 bg-neutral-900 px-2.5 py-2">
        <div className="flex items-center gap-1">
          <Button
            disabled={plan.sections.length <= 1}
            onClick={() => stepSection(-1)}
            title="Local anterior"
          >
            <ChevronLeft size={13} /> Anterior
          </Button>
          <Button
            disabled={plan.sections.length <= 1}
            onClick={() => stepSection(1)}
            title="Próximo local"
          >
            Próximo <ChevronRight size={13} />
          </Button>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => acceptAiSuggestions()}
            title="Aceitar todas as sugestões pendentes em todos os locais"
            className="flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/15"
          >
            <CheckCheck size={13} /> Tudo ({stats.pending})
          </button>
          <button
            type="button"
            onClick={() => rejectAiSuggestions()}
            title="Descartar todas as sugestões pendentes em todos os locais (Ctrl+Z desfaz)"
            className="rounded p-1 text-neutral-500 hover:bg-red-500/15 hover:text-red-400"
            aria-label="Descartar todas as sugestões"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>
    </aside>
  );
}
