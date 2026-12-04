/**
 * Learning from a review, in the store (the pure part is lib/agent/reviewLessons.ts): the run
 * that reads what the person decided about the agent's suggestions and proposes lessons to the
 * company's memory, the lessons it proposed waiting for a decision right where the review ended,
 * and the start of that run by itself when the company turned it on.
 *
 * The run is a task of the built-in agent (`sendAgentMessage` with a task, see agentTurn.ts),
 * not a phase of the pass. The decisions it read are marked as learned from on the takeoff when
 * it ends, so the offer does not come back for them: that is not an edit of the user's, so it
 * makes no undo step (as `saveAgentViews`), and undo keeps the marks (store/project.ts).
 */
import { usdCentsToMicroUsd } from "@rlpapp/shared/takeoff/agentModels";
import type { AgentMemory, MemoryEntry } from "../lib/agent/memory";
import {
  collectingLessons,
  REVIEW_LESSONS_TASK,
  reviewLessonsOffer,
} from "../lib/agent/reviewLessons";
import { markReviewLearned, reviewDigest } from "../lib/agent/reviewLog";
import { aiStats } from "../lib/aiReview";
import { AgentMemoryRefusal } from "./agentMemory";
import type { State } from "./index";
import { errorMessage, type Slice } from "./shared";

export interface AgentLessonsState {
  /** running: the lessons run is under way; done: it ended and what it found is on screen. */
  status: "idle" | "running" | "done";
  /** The takeoff the run was about (see `lessonsKeyOf`): another one shows nothing of it. */
  takeoff: string | null;
  /** Decisions of the review the run read. */
  decisions: number;
  /** Memory entries the run proposed, in the order it proposed them. */
  proposed: string[];
  /** Those this account may not approve: they wait for someone who can. */
  waiting: string[];
  /** Why the run did not finish, in Portuguese. */
  error: string | null;
}

export interface AgentLessonsSlice {
  agentLessons: AgentLessonsState;
  /**
   * Run the lessons of the review of the open takeoff. Does nothing when there is nothing new
   * to learn from (reviewLessonsOffer) or the agent is busy.
   */
  learnFromReview(): Promise<void>;
  /** Not this review: its decisions are marked as learned from without a run. */
  dismissReviewLessons(): void;
  /** Approve a lesson for the whole company; refused for lack of access, it stays waiting. */
  approveReviewLesson(id: string): Promise<void>;
  discardReviewLesson(id: string): Promise<void>;
  /** Close what the last run left on screen. */
  closeReviewLessons(): void;
}

const IDLE: AgentLessonsState = {
  status: "idle",
  takeoff: null,
  decisions: 0,
  proposed: [],
  waiting: [],
  error: null,
};

/** The takeoff open now, as the lessons state names it: the same file reopened is another. */
export const lessonsKeyOf = (s: Pick<State, "projectSession" | "project">): string =>
  `${s.projectSession}:${s.project.id}`;

/**
 * Whether the built-in agent can run now: an account with the access, the AI turned on by the
 * company and budget left. The offer is not made otherwise: it would be a button that refuses.
 */
export function selectCanRunAgent(s: State): boolean {
  const status = s.agentStatus;
  if (s.account.status !== "signedIn" || s.account.offline || !status) return false;
  if (!status.hasPermission || !status.enabled) return false;
  const over = (budgetCents: number, usedMicroUsd: number) =>
    budgetCents > 0 && usedMicroUsd >= usdCentsToMicroUsd(budgetCents);
  return (
    !over(status.companyBudgetUsdCents, status.companyUsedMicroUsd) &&
    !over(status.userBudgetUsdCents, status.userUsedMicroUsd)
  );
}

export interface ReviewLessonView {
  entry: MemoryEntry;
  /** proposed: waits for this person; waiting: for someone who may approve; approved: in use. */
  state: "proposed" | "waiting" | "approved";
}

/**
 * The lessons of the last run as the memory holds them now: one somebody discarded since (here
 * or on another machine) is gone, one somebody approved is in use.
 */
export function reviewLessonViews(
  lessons: AgentLessonsState,
  memory: AgentMemory,
): ReviewLessonView[] {
  return lessons.proposed.flatMap((id): ReviewLessonView[] => {
    const entry = memory.entries.find((e) => e.id === id);
    if (!entry) return [];
    if (entry.status === "ativa") return [{ entry, state: "approved" }];
    return [{ entry, state: lessons.waiting.includes(id) ? "waiting" : "proposed" }];
  });
}

export const createAgentLessonsSlice: Slice<AgentLessonsSlice> = (set, get) => {
  /** Change the lessons state, unless another takeoff's run replaced it meanwhile. */
  const update = (takeoff: string, patch: Partial<AgentLessonsState>) => {
    const current = get().agentLessons;
    if (current.takeoff === takeoff) set({ agentLessons: { ...current, ...patch } });
  };

  return {
    agentLessons: IDLE,

    learnFromReview: async () => {
      const { project, agentRunning, agentCompacting, agentPassActive } = get();
      if (agentRunning || agentCompacting || agentPassActive) return;
      if (get().agentLessons.status === "running") return;
      const offer = reviewLessonsOffer(project);
      const digest = offer && reviewDigest(project);
      if (!offer || !digest) return;
      // what the run reads is what it will have learned from: decisions taken while it runs
      // stay for the next one
      const covered = project.aiReviewLog;
      const takeoff = lessonsKeyOf(get());
      const proposed: string[] = [];
      set({
        agentLessons: { ...IDLE, status: "running", takeoff, decisions: offer.decisions },
      });

      let failure: string | null = null;
      let learned = false;
      try {
        const turn = await get().sendAgentMessage(digest, {
          task: REVIEW_LESSONS_TASK,
          context: (ctx) =>
            collectingLessons(ctx, (stored) => {
              proposed.push(stored.id);
              update(takeoff, { proposed: [...proposed] });
            }),
        });
        // a run that stopped by itself read the review, whether or not it found a pattern; one
        // cut short (turns, tokens) counts when it got to propose something
        learned = turn.status === "completed" && (!turn.unfinished || proposed.length > 0);
        if (turn.status === "aborted") failure = "A rodada foi interrompida.";
        else if (!learned) {
          failure = get().agentError ?? "A rodada terminou antes de concluir. Tente de novo.";
        }
      } catch (e) {
        failure = errorMessage(e);
      }

      if (learned && lessonsKeyOf(get()) === takeoff) {
        const next = markReviewLearned(get().project, covered);
        if (next !== get().project) set({ project: next, dirty: true });
      }
      // a run that did not get there leaves its reason on screen, and the offer comes back
      // once that is closed: the decisions were not marked
      update(takeoff, { status: "done", error: learned ? null : failure });
    },

    dismissReviewLessons: () => {
      const { project } = get();
      const next = markReviewLearned(project, project.aiReviewLog);
      if (next !== project) set({ project: next, dirty: true });
    },

    approveReviewLesson: async (id) => {
      const takeoff = get().agentLessons.takeoff;
      try {
        await get().approveAgentMemory(id);
        get().setStatus("Lição aprovada: os agentes de toda a empresa passam a ler");
      } catch (e) {
        if (e instanceof AgentMemoryRefusal && e.forbidden && takeoff) {
          const { waiting } = get().agentLessons;
          if (!waiting.includes(id)) update(takeoff, { waiting: [...waiting, id] });
          get().setStatus("Sua conta não aprova memórias: a lição foi enviada para aprovação");
          return;
        }
        get().setStatus(errorMessage(e));
      }
    },

    discardReviewLesson: async (id) => {
      try {
        await get().removeAgentMemory(id);
      } catch (e) {
        get().setStatus(errorMessage(e));
      }
    },

    closeReviewLessons: () => {
      if (get().agentLessons.status !== "running") set({ agentLessons: IDLE });
    },
  };
};

/**
 * Start the lessons run by itself when a person completes a review, if the company turned that
 * on (App Takeoff → IA, `autoReviewLessons` of the agent status). "Completes" is the edit that
 * leaves no suggestion pending on the same takeoff: opening a takeoff reviewed long ago starts
 * nothing, and neither does anything while the agent itself is working. Returns the function
 * that stops watching.
 */
export function watchReviewCompletion(store: {
  getState(): State;
  subscribe(listener: (state: State, prev: State) => void): () => void;
}): () => void {
  return store.subscribe((s, prev) => {
    if (s.project === prev.project || !s.agentStatus?.autoReviewLessons) return;
    if (lessonsKeyOf(s) !== lessonsKeyOf(prev)) return;
    if (s.agentRunning || s.agentCompacting || s.agentPassActive) return;
    if (s.agentLessons.status === "running" || !selectCanRunAgent(s)) return;
    if (aiStats(prev.project).pending === 0 || !reviewLessonsOffer(s.project)) return;
    // after the edit that completed the review has settled, not in the middle of it
    queueMicrotask(() => void store.getState().learnFromReview());
  });
}
