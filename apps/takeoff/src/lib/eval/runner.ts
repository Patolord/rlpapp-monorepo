/**
 * Runs the built-in agent for the eval and records what it spent: tokens by kind, cache hits,
 * estimated USD cost, wall time and tool calls. Two ways, both on the loop of conversation.ts:
 *
 * - `runEvalPass`, the default: the pass as the app runs it (store/agentPass.ts `runAgentPass`
 *   with the local driver). `runPass` decides the steps from where the takeoff stands; each run
 *   of a phase is a fresh conversation with that phase's system prompt, only its tools and the
 *   kickoff the app would send; the plan is approved with no one there. The marking runs one
 *   unit at a time (a discipline, agent/markingUnits.ts), as in the app: each run of it is one
 *   unit's conversation and is recorded with the unit. Every run of a phase is measured by
 *   itself, and the takeoff is kept as each one left it, for the quality of each phase
 *   (phaseQuality.ts).
 * - `runEvalAgent`: one long conversation with the whole method and every tool, as the agent ran
 *   before the pass became a workflow. Kept to compare the two.
 *
 * Both work against the app open in a browser dev tab (the Vite `/mcp` bridge, real PDFs) and
 * against an in-memory `AgentContext` with a mock model in the tests (host.ts).
 */

import {
  DEFAULT_TAKEOFF_AGENT_EFFORT,
  DEFAULT_TAKEOFF_AGENT_MODEL,
  type TakeoffAgentEffort,
} from "@rlpapp/shared/takeoff/agentModels";
import type { AgentContext } from "../agent/context";
import { buildAgentSystemPrompt, buildPhaseSystemPrompt } from "../agent/instructions";
import { passRunLabel } from "../agent/pass/phases";
import { localPassDriver, type PassOutcome, runPass } from "../agent/pass/runner";
import type { Project } from "../types";
import { type EvalTranscriptTurn, type ModelAccess, runConversation } from "./conversation";
import { contextHost, devTabHost, type EvalHost, resultJson } from "./host";
import { type PhaseSettings, phaseTotals, sumUsage } from "./passMetrics";
import type { PageRead, PassEvidence, PhaseSnapshot, ReviewGap } from "./phaseQuality";
import { drawingPages, ReadingWatch } from "./readingWatch";
import type { EvalRunMetrics } from "./report";
import type { PhaseTranscript } from "./transcript";

export const DEFAULT_EVAL_PROMPT =
  "Faça o levantamento completo das plantas abertas seguindo o método padrão: leia a memória da empresa, verifique ou calibre as escalas, delimite os ambientes, crie os itens no catálogo/disciplinas corretas, marque todas as contagens e trechos, execute review_takeoff e feche a passada com finish_check antes de concluir.";

export const DEFAULT_DEV_URL = "http://localhost:1420";

interface EvalRunOptions extends ModelAccess {
  /** Model id (e.g. `claude-opus-5-5`, `claude-sonnet-5-5`). */
  model?: string;
  /** Anthropic reasoning effort (`low`, `medium`, `high`). */
  effort?: TakeoffAgentEffort;
  /** Model turns before a conversation is cut (in a pass: each run of a phase). */
  maxTurns?: number;
  /** Maximum output tokens per turn. */
  maxTokensPerTurn?: number;
  /** Optional extra company instructions appended to the system prompt. */
  instructionsExtra?: string;
  /** Provide either a local `AgentContext` (tests) or the dev tab's origin (`devUrl`). */
  ctx?: AgentContext;
  /** Origin of the app in browser dev mode (defaults to `http://localhost:1420`). */
  devUrl?: string;
  /** Progress callback for CLI logging. */
  onProgress?: (line: string) => void;
}

export interface EvalAgentOptions extends EvalRunOptions {
  /** Prompt handed to the agent. */
  prompt?: string;
}

export interface EvalPassOptions extends EvalRunOptions {
  /** The model and effort of a phase, where they differ from `model` and `effort`. */
  phases?: PhaseSettings;
}

export interface EvalAgentRunResult {
  text: string;
  metrics: EvalRunMetrics;
  /** Turn by turn, to read why a run went the way it did. */
  transcript: EvalTranscriptTurn[];
}

export interface EvalPassResult {
  outcome: PassOutcome;
  /** The totals of the pass, with every run of a phase and the totals per phase in `pass`. */
  metrics: EvalRunMetrics;
  /** Each run of a phase with what was said in it. */
  phases: PhaseTranscript[];
  /** What the quality of each phase is worked out from (phaseQuality.ts `passQuality`). */
  evidence: PassEvidence;
  /** The takeoff the pass left. */
  candidate: Project;
}

const hostOf = (options: EvalRunOptions): EvalHost =>
  options.ctx ? contextHost(options.ctx) : devTabHost(options.devUrl ?? DEFAULT_DEV_URL);

/**
 * The old shape: one conversation with the whole method (`AGENT_INSTRUCTIONS`) and every tool.
 */
export async function runEvalAgent(options: EvalAgentOptions): Promise<EvalAgentRunResult> {
  const maxTurns = Math.max(1, options.maxTurns ?? 60);
  const result = await runConversation({
    access: options,
    modelId: options.model ?? DEFAULT_TAKEOFF_AGENT_MODEL,
    effort: options.effort ?? DEFAULT_TAKEOFF_AGENT_EFFORT,
    system: buildAgentSystemPrompt(options.instructionsExtra),
    prompt: options.prompt ?? DEFAULT_EVAL_PROMPT,
    tools: hostOf(options).tools(),
    maxTurns,
    maxTokensPerTurn: options.maxTokensPerTurn ?? 8192,
    onProgress: options.onProgress,
  });
  const stoppedAtTurnLimit = result.ended === "turn_limit";
  if (stoppedAtTurnLimit) {
    options.onProgress?.(`Parou no limite de ${maxTurns} turnos, com o agente ainda trabalhando.`);
  }
  if (result.error) options.onProgress?.(`A chamada do modelo falhou: ${result.error}`);
  const { usage } = result;
  return {
    text: result.text,
    metrics: {
      model: result.model,
      effort: result.effort,
      turns: usage.turns,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      cacheCreationTokens: usage.cacheCreationTokens,
      costMicroUsd: usage.costMicroUsd,
      durationMs: usage.durationMs,
      toolsCalled: usage.toolsCalled,
      toolErrors: usage.toolErrors,
      imagesSent: usage.imagesSent,
      longContextCalls: usage.longContextCalls ?? 0,
      longContextCostMicroUsd: usage.longContextCostMicroUsd ?? 0,
      ...(stoppedAtTurnLimit ? { stoppedAtTurnLimit } : {}),
      ...(result.error ? { error: result.error } : {}),
    },
    transcript: result.transcript,
  };
}

/** What review_takeoff lists on the takeoff as it stands; undefined when it cannot be asked. */
async function reviewGaps(host: EvalHost): Promise<ReviewGap[] | undefined> {
  try {
    const review = resultJson(await host.call("review_takeoff"));
    if (!review || !Array.isArray(review.gaps)) return undefined;
    return review.gaps.flatMap((raw) => {
      const gap = (raw ?? {}) as { kind?: unknown; message?: unknown };
      return typeof gap.kind === "string"
        ? [{ kind: gap.kind, message: typeof gap.message === "string" ? gap.message : "" }]
        : [];
    });
  } catch {
    return undefined;
  }
}

/**
 * The pass as the app runs it, measured phase by phase. It goes on from where the takeoff
 * stands, as the app does: for a clean measure, start from a takeoff with only the drawings.
 */
export async function runEvalPass(options: EvalPassOptions): Promise<EvalPassResult> {
  const startedAt = Date.now();
  const say = options.onProgress ?? (() => {});
  const model = options.model ?? DEFAULT_TAKEOFF_AGENT_MODEL;
  const effort = options.effort ?? DEFAULT_TAKEOFF_AGENT_EFFORT;
  const host = hostOf(options);

  const found = await host.refresh();
  if (found.drawings.length === 0) {
    throw new Error("O takeoff não tem planta: abra o app com ?pdf=<caminho do PDF>.");
  }
  if (found.aiWorkflow || found.measurements.length > 0) {
    say(
      "Aviso: o takeoff já tem uma passada ou marcações. A passada continua de onde ele está; para medir do zero, recarregue a aba do app.",
    );
  }
  // started here, not by the model, as the app does: the plan gate holds from the first call
  await host.startPass();
  const initial = await host.refresh();
  const watch = new ReadingWatch(await drawingPages(host), () => host.project().activeDrawingId);

  const snapshots: PhaseSnapshot[] = [];
  const phases: PhaseTranscript[] = [];
  let pages: PageRead[] | undefined;

  const outcome = await runPass({
    // no backend pass here: the same rule the backend's workflow applies, run locally
    driver: localPassDriver(),
    project: () => host.project(),
    runPhase: async (run) => {
      const setting = options.phases?.[run.phase.id];
      // a run of the marking is one unit's (a discipline): named, and counted by itself
      say(
        `=== Fase ${passRunLabel(run.phase.id, run.unit?.label)} (${run.phase.id}), rodada ${run.attempt} ===`,
      );
      const result = await runConversation({
        access: options,
        modelId: setting?.model ?? model,
        effort: setting?.effort ?? effort,
        // a phase gets its own prompt, only its tools and a fresh context (llm/run.ts)
        system: buildPhaseSystemPrompt(run.phase.id, options.instructionsExtra),
        prompt: run.kickoff,
        tools: host.tools(run.phase.tools),
        maxTurns: options.maxTurns ?? 60,
        maxTokensPerTurn: options.maxTokensPerTurn ?? 8192,
        onProgress: options.onProgress,
        onToolCall: (call) => watch.observe(call),
      });
      snapshots.push({
        phase: run.phase.id,
        attempt: run.attempt,
        project: await host.refresh(),
      });
      if (run.phase.id === "reading") pages = watch.pages();
      phases.push({
        run: {
          phase: run.phase.id,
          ...(run.unit ? { unit: run.unit.label } : {}),
          attempt: run.attempt,
          model: result.model,
          effort: result.effort,
          ended: result.ended,
          ...(result.error ? { error: result.error } : {}),
          ...result.usage,
        },
        kickoff: run.kickoff,
        turns: result.transcript,
      });
      if (result.error) say(`A chamada do modelo falhou: ${result.error}`);
      // as store/agentTurn.ts reports a turn: cut short is "unfinished", and the pass runs the
      // phase again; a failed call ends the pass
      if (result.ended === "error") return { status: "error", tools: result.toolsDone };
      return {
        status: "completed",
        unfinished: result.ended !== "completed",
        tools: result.toolsDone,
      };
    },
  });

  const finalGaps = snapshots.some((s) => s.phase === "checking")
    ? await reviewGaps(host)
    : undefined;
  const runs = phases.map((p) => p.run);
  const total = sumUsage(runs);
  const models = [...new Set(runs.map((r) => r.model))];
  const efforts = [...new Set(runs.map((r) => r.effort))];
  const sameEffort = runs.length === 0 ? effort : efforts.length === 1 ? efforts[0] : undefined;

  return {
    outcome,
    metrics: {
      model: models.join(" + ") || model,
      ...(sameEffort ? { effort: sameEffort } : {}),
      turns: total.turns,
      inputTokens: total.inputTokens,
      outputTokens: total.outputTokens,
      cacheReadTokens: total.cacheReadTokens,
      cacheCreationTokens: total.cacheCreationTokens,
      costMicroUsd: total.costMicroUsd,
      durationMs: Math.max(0, Date.now() - startedAt),
      toolsCalled: total.toolsCalled,
      toolErrors: total.toolErrors,
      imagesSent: total.imagesSent,
      longContextCalls: total.longContextCalls ?? 0,
      longContextCostMicroUsd: total.longContextCostMicroUsd ?? 0,
      pass: { outcome, runs, phases: phaseTotals(runs) },
    },
    phases,
    evidence: {
      initial,
      snapshots,
      ...(pages ? { pages } : {}),
      ...(finalGaps ? { finalGaps } : {}),
    },
    candidate: host.project(),
  };
}
