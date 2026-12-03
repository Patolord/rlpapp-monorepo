/**
 * Learning from a review: when a person has decided every suggestion of the agent, a short run
 * reads what they did (the digest of reviewLog.ts) and proposes lessons for the company's
 * memory, which the person approves one by one. It is not a phase of the pass: a review often
 * ends days after the pass did, so it is a task of its own (task.ts), offered by the review UI
 * or, when the company turned that on, started by itself as the review is completed.
 *
 * This file is the pure part: the task, when to offer it and the cap on what one run may
 * propose. The store runs it (store/agentLessons.ts).
 */
import { TAKEOFF_AGENT_RUN_PURPOSE_LABELS } from "@rlpapp/shared/takeoff/agentRunPurpose";
import { aiStats } from "../aiReview";
import type { Project } from "../types";
import type { AgentContext } from "./context";
import { buildReviewLessonsSystemPrompt } from "./instructions";
import type { MemoryAdded } from "./memory";
import { type UnlearnedReview, unlearnedReview } from "./reviewLog";
import type { AgentTask } from "./task";

/** Lessons one run may propose: a handful a person reads and decides in a minute. */
export const MAX_REVIEW_LESSONS = 5;

/**
 * Corrections (suggestions changed or discarded) a review needs before it is worth a run: one
 * discarded marking is not a pattern, and a review that accepted everything corrects nothing.
 */
export const MIN_CORRECTIONS_TO_LEARN = 2;

/**
 * The lessons run. It reads the memory and proposes to it, and may look up the line, the scale
 * or the kit behind a group of decisions. No view_page: a discarded marking is gone and the log
 * keeps no coordinates, so there is nowhere to point the picture, and a lesson read off one
 * look at one sheet is a note about this job, which is what the run must not write.
 */
export const REVIEW_LESSONS_TASK: AgentTask = {
  id: "review_lessons",
  label: TAKEOFF_AGENT_RUN_PURPOSE_LABELS.review_lessons,
  tools: ["get_memory", "propose_memory", "get_takeoff", "list_kits"],
  maxTurns: 12,
  systemPrompt: (instructionsExtra) =>
    buildReviewLessonsSystemPrompt(MAX_REVIEW_LESSONS, instructionsExtra),
};

/**
 * What the review UI offers to learn from: the decisions no lessons run covered, once nothing
 * is left pending and the person corrected enough for a pattern to show. Null otherwise.
 */
export function reviewLessonsOffer(project: Project): UnlearnedReview | null {
  if (!project.aiReviewLog || aiStats(project).pending > 0) return null;
  const unlearned = unlearnedReview(project.aiReviewLog);
  return unlearned.corrections >= MIN_CORRECTIONS_TO_LEARN ? unlearned : null;
}

/**
 * The context of a lessons run: what propose_memory stores is handed to `onProposed` (a new
 * proposal, or the same lesson already waiting from another review), and past `max` lessons
 * the next one is refused, whatever the model was told. A lesson the memory already holds in
 * use needs no approval and is not counted.
 */
export function collectingLessons(
  ctx: AgentContext,
  onProposed: (stored: MemoryAdded) => void,
  max = MAX_REVIEW_LESSONS,
): AgentContext {
  const proposed = new Set<string>();
  return {
    ...ctx,
    proposeMemory: async (input) => {
      if (proposed.size >= max) {
        throw new Error(
          `esta revisão já tem ${max} lições propostas, o limite de uma rodada: as demais ficam para a próxima`,
        );
      }
      const stored = await ctx.proposeMemory(input);
      if (stored.status === "proposta" && !proposed.has(stored.id)) {
        proposed.add(stored.id);
        onProposed(stored);
      }
      return stored;
    },
  };
}
