import { BookOpen, Check, Loader2, Square, Trash2, X } from "lucide-react";
import { useMemo } from "react";
import type { MemoryKind } from "../lib/agent/memory";
import { reviewLessonsOffer } from "../lib/agent/reviewLessons";
import { aiStats } from "../lib/aiReview";
import { useStore } from "../store";
import {
  lessonsKeyOf,
  type ReviewLessonView,
  reviewLessonViews,
  selectCanRunAgent,
} from "../store/agentLessons";
import { selectCanEditAgentMemory } from "../store/agentMemory";
import { Button } from "./ui";

const KIND_LABEL: Record<MemoryKind, string> = {
  nota: "Anotação",
  termo: "Termo",
  simbolo: "Símbolo",
};

const decisionsText = (n: number): string => (n === 1 ? "1 decisão" : `${n} decisões`);

function Lesson({ lesson, editable }: { lesson: ReviewLessonView; editable: boolean }) {
  const { approveReviewLesson, discardReviewLesson } = useStore.getState();
  const { entry, state } = lesson;
  return (
    <li className="flex items-start gap-2 rounded-md bg-neutral-800/60 px-2.5 py-2 ring-1 ring-neutral-800">
      <div className="min-w-0 flex-1 whitespace-normal">
        <div className="text-[11px] text-neutral-500">
          {KIND_LABEL[entry.kind]} · {entry.scope || "Todos os projetos"}
        </div>
        <div className="mt-0.5 text-neutral-100">
          {entry.text}
          {entry.target && entry.target !== entry.text && (
            <span className="text-neutral-400"> → {entry.target}</span>
          )}
        </div>
      </div>
      {state === "approved" ? (
        <span className="flex h-8 shrink-0 items-center gap-1 text-[11px] text-emerald-500">
          <Check size={13} /> Aprovada
        </span>
      ) : state === "waiting" ? (
        <span
          className="flex h-8 shrink-0 items-center text-[11px] text-neutral-400"
          title="Sua conta não aprova memórias da IA: a lição espera alguém que possa aprovar, em IA → Memória"
        >
          Enviada para aprovação
        </span>
      ) : (
        <>
          <Button
            variant="primary"
            disabled={!editable}
            onClick={() => void approveReviewLesson(entry.id)}
            title="A partir de agora os agentes de todos os usuários leem esta lição"
          >
            <Check size={14} /> Aprovar
          </Button>
          <button
            type="button"
            disabled={!editable}
            aria-label="Descartar a lição"
            title="Descartar a lição"
            onClick={() => void discardReviewLesson(entry.id)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-neutral-400 hover:bg-neutral-700 hover:text-neutral-100 disabled:opacity-40 disabled:hover:bg-transparent"
          >
            <Trash2 size={14} />
          </button>
        </>
      )}
    </li>
  );
}

/**
 * Where the review bar was, once no suggestion is left pending: the offer to learn from what
 * the person decided ("Aprender com esta revisão"), the run while it works, and the lessons it
 * proposed for the company's memory, each to approve or discard (store/agentLessons.ts).
 */
export function AiReviewLessons() {
  const project = useStore((s) => s.project);
  const lessons = useStore((s) => s.agentLessons);
  const memory = useStore((s) => s.agentMemory);
  const here = useStore((s) => s.agentLessons.takeoff === lessonsKeyOf(s));
  const canRun = useStore(selectCanRunAgent);
  const busy = useStore((s) => s.agentRunning || s.agentCompacting || s.agentPassActive);
  const editable = useStore((s) => selectCanEditAgentMemory(s) && !s.agentMemorySync.saving);
  const similarPreview = useStore((s) => s.similarPreview);
  const { learnFromReview, dismissReviewLessons, closeReviewLessons, stopAgentRun } =
    useStore.getState();

  const offer = useMemo(() => reviewLessonsOffer(project), [project]);
  const reviewing = useMemo(() => aiStats(project).pending > 0, [project]);
  const views = useMemo(() => reviewLessonViews(lessons, memory), [lessons, memory]);

  // the review bar has this spot while suggestions wait (a new pass drew some), and the
  // "localizar semelhantes" preview uses it too and needs an answer first
  if (reviewing || similarPreview) return null;
  const shell =
    "enter-drop absolute left-1/2 top-3 z-20 flex w-[30rem] max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex-col gap-2 rounded-lg border border-violet-400 bg-neutral-900 px-3 py-2 text-xs shadow-xl";
  const title = "flex items-center gap-1.5 font-medium text-violet-700";

  if (here && lessons.status === "running") {
    return (
      <div className={shell}>
        <div className="flex items-center gap-2">
          <span className={`${title} min-w-0 flex-1`}>
            <Loader2 size={14} className="animate-spin text-violet-600" />
            Aprendendo com a revisão ({decisionsText(lessons.decisions)})…
          </span>
          <Button onClick={stopAgentRun} title="Interrompe a rodada; as decisões ficam para depois">
            <Square size={12} /> Parar
          </Button>
        </div>
        {views.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {views.map((v) => (
              <Lesson key={v.entry.id} lesson={v} editable={false} />
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (here && lessons.status === "done") {
    const decided = views.every((v) => v.state !== "proposed");
    return (
      <div className={shell}>
        <div className="flex items-center gap-2">
          <span className={`${title} min-w-0 flex-1`}>
            <BookOpen size={14} className="text-violet-600" />
            {views.length > 0
              ? `Lições da revisão (${views.length})`
              : lessons.error
                ? "Lições da revisão"
                : "Nenhuma lição nova nesta revisão"}
          </span>
          <button
            type="button"
            onClick={closeReviewLessons}
            aria-label="Fechar"
            title={
              decided
                ? "Fechar"
                : "Fechar: as lições não decididas continuam em IA → Memória, como propostas"
            }
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
          >
            <X size={14} />
          </button>
        </div>
        {lessons.error && <p className="whitespace-normal text-amber-300">{lessons.error}</p>}
        {views.length > 0 ? (
          <>
            <p className="whitespace-normal text-neutral-400">
              O agente propôs estas regras para a memória da empresa a partir das suas{" "}
              {decisionsText(lessons.decisions)}. Só passam a valer depois de aprovadas.
            </p>
            <ul className="flex flex-col gap-1.5">
              {views.map((v) => (
                <Lesson key={v.entry.id} lesson={v} editable={editable} />
              ))}
            </ul>
          </>
        ) : (
          !lessons.error && (
            <p className="whitespace-normal text-neutral-400">
              O agente leu as suas {decisionsText(lessons.decisions)} e não encontrou um padrão que
              valha como regra para os próximos levantamentos.
            </p>
          )
        )}
      </div>
    );
  }

  // nothing to offer while the agent works, or where it cannot run at all
  if (!offer || !canRun || busy) return null;
  return (
    <div className={shell}>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <span
          className={title}
          title={`Nesta revisão você corrigiu ou descartou ${offer.corrections} ${offer.corrections === 1 ? "sugestão" : "sugestões"} da IA`}
        >
          <BookOpen size={14} className="text-violet-600" />
          Revisão concluída
        </span>
        <Button
          variant="primary"
          onClick={() => void learnFromReview()}
          title="O agente lê o que você aceitou, corrigiu e descartou e propõe regras para a memória da empresa; você aprova cada uma"
        >
          Aprender com esta revisão ({decisionsText(offer.decisions)})
        </Button>
        <Button
          onClick={dismissReviewLessons}
          title="Não aprender com esta revisão: a oferta não volta para estas decisões"
        >
          Dispensar
        </Button>
      </div>
    </div>
  );
}
