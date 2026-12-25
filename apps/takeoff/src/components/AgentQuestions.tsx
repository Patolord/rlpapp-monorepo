import { MessageCircleQuestion } from "lucide-react";
import { useMemo, useState } from "react";
import { aiStats } from "../lib/aiReview";
import type { AgentQuestion } from "../lib/types";
import { useStore } from "../store";
import { Button } from "./ui";

function useOpenQuestions(): AgentQuestion[] {
  const questions = useStore((s) => s.project.agentQuestions);
  return useMemo(() => (questions ?? []).filter((q) => q.answeredAt === undefined), [questions]);
}

function QuestionRow({ question }: { question: AgentQuestion }) {
  const [draft, setDraft] = useState("");
  const line = useStore((s) => s.project.items.find((i) => i.id === question.itemId)?.name);
  const answerAgentQuestion = useStore((s) => s.answerAgentQuestion);
  return (
    <li className="whitespace-normal text-[11px] leading-snug">
      <p className="font-medium text-neutral-100">{question.text}</p>
      {line && <p className="text-neutral-400">Linha: {line}</p>}
      {question.assumption && (
        <p className="text-neutral-300">Considerado por enquanto: {question.assumption}</p>
      )}
      <form
        className="mt-1 flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          answerAgentQuestion(question.id, draft);
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
          aria-label={`Resposta: ${question.text}`}
          placeholder="Sua resposta"
          className="h-7 min-w-0 flex-1 rounded bg-neutral-950 px-2 text-xs text-neutral-100 outline-none ring-1 ring-neutral-700 focus:ring-violet-500"
        />
        <Button type="submit" disabled={!draft.trim()} className="h-7">
          Responder
        </Button>
      </form>
    </li>
  );
}

/**
 * What an outside agent could not settle from the drawings, answered here: the answer stays on
 * the takeoff and the agent reads it back with the budget.
 */
export function AgentQuestions() {
  const questions = useOpenQuestions();
  if (questions.length === 0) return null;
  return (
    <details open className="border-t border-neutral-800 bg-violet-500/10 px-3 py-2">
      <summary className="flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-violet-800">
        <MessageCircleQuestion size={12} className="shrink-0" />
        Perguntas do agente ({questions.length})
      </summary>
      <ul className="mt-1.5 flex max-h-52 flex-col gap-2.5 overflow-y-auto p-px">
        {questions.map((q) => (
          <QuestionRow key={q.id} question={q} />
        ))}
      </ul>
    </details>
  );
}

/** The questions on their own, once there is no suggestion left for the review panel to show. */
export function AgentQuestionsCard() {
  const questions = useOpenQuestions();
  const reviewing = useStore((s) => aiStats(s.project).pending > 0);
  const similarPreview = useStore((s) => s.similarPreview);
  if (questions.length === 0 || reviewing || similarPreview) return null;
  return (
    <aside
      aria-label="Perguntas do agente"
      className="enter-drop absolute left-3 top-14 z-20 w-[24.5rem] max-w-[calc(100%-1.5rem)] overflow-hidden rounded-xl border border-violet-400 bg-neutral-900/95 text-xs text-neutral-100 shadow-2xl backdrop-blur-sm"
    >
      <AgentQuestions />
    </aside>
  );
}
