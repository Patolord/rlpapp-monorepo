/**
 * Built-in AI agent loop running in the desktop/web editor via Vercel AI SDK v7.
 *
 * Tools execute directly against `AgentContext` (local PDFs, canvas crops,
 * Zustand store) while model calls stream through the company's Convex proxy
 * (`/takeoff/agent/messages`), authenticated with the signed-in user's short
 * ES256 JWT.
 */

import { createAnthropic } from "@ai-sdk/anthropic";
import { contextWindowForAgentModel } from "@rlpapp/shared/takeoff/agentModels";
import { type LanguageModel, type ModelMessage, stepCountIs, streamText } from "ai";
import { getConvexSiteUrl } from "../../account/config";
import { getJwt } from "../../account/session";
import type { AgentContext } from "../context";
import { buildAgentSystemPrompt, buildPhaseSystemPrompt } from "../instructions";
import type { PassPhase } from "../pass/phases";
import type { AgentTask } from "../task";
import { AGENT_TOOLS } from "../tools";
import { compactStepMessagesIfNeeded } from "./compaction";
import { prepareStepMessages } from "./promptCache";
import { buildAiSdkTools, type ToolActivityHooks } from "./tools";
import type { TranscriptMessage } from "./transcript";

export interface RunTakeoffAgentOptions {
  /** Conversation history prior to this user prompt (text-only stubs). */
  history: readonly TranscriptMessage[];
  /** Optional LLM-compacted summary of messages prior to `history`. */
  summary?: string;
  /** New prompt typed by the estimator. */
  prompt: string;
  /** Local takeoff context (real `appContext` or `fakeApp().ctx` in tests). */
  ctx: AgentContext;
  /** Model id enforced by company settings (informational; proxy also forces it). */
  modelId: string;
  /** Maximum model turns for this run. */
  maxTurns: number;
  /** Maximum output tokens per turn. */
  maxTokensPerTurn: number;
  /** Optional extra company instructions appended to `AGENT_INSTRUCTIONS`. */
  instructionsExtra?: string;
  /**
   * One phase of a pass the app drives (pass/runner.ts): its own system prompt and only its
   * tools, in place of the whole method and every tool.
   */
  phase?: PassPhase;
  /**
   * A run of its own outside the pass (task.ts, e.g. the lessons of a review): its system
   * prompt and only its tools, as a phase. Ignored when `phase` is given.
   */
  task?: AgentTask;
  /** Convex `takeoffAgentRuns` id attached via `x-takeoff-run-id`. */
  runId?: string;
  /** Optional model override for tests (`MockLanguageModelV4`). */
  modelOverride?: LanguageModel;
  /** Optional abort signal wired to the Stop button. */
  abortSignal?: AbortSignal;
  /** Live callbacks for streaming UI updates. */
  onTextDelta?: (delta: string) => void;
  onToolStart?: ToolActivityHooks["onToolStart"];
  onToolFinish?: ToolActivityHooks["onToolFinish"];
  onStepFinish?: (info: {
    stepNumber: number;
    inputTokens: number;
    outputTokens: number;
    promptTokens: number;
  }) => void;
  onContextCompacted?: (info: {
    summarizedCount: number;
    beforeTokens: number;
    afterTokens: number;
  }) => void;
}

export interface RunTakeoffAgentResult {
  text: string;
  steps: number;
  aborted: boolean;
  finishReason?: string;
  hitTurnLimit?: boolean;
  hitTokenLimit?: boolean;
  lastPromptTokens?: number;
  peakPromptTokens?: number;
  midRunCompactions?: number;
}

export { buildAgentSystemPrompt };

/**
 * Convert persisted text transcript turns (and optional compacted summary) into
 * AI SDK `ModelMessage[]`, merging adjacent same-role turns so Anthropic role
 * alternation stays valid even if an earlier assistant turn produced no text.
 */
export function transcriptToModelMessages(
  history: readonly TranscriptMessage[],
  prompt: string,
  summary?: string,
): ModelMessage[] {
  const messages: ModelMessage[] = [];
  const push = (role: "user" | "assistant", text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const prev = messages[messages.length - 1];
    if (prev && prev.role === role && typeof prev.content === "string") {
      prev.content = `${prev.content}\n\n${clean}`;
      return;
    }
    messages.push({ role, content: clean });
  };

  if (summary?.trim()) {
    push("user", `[Resumo compactado da conversa anterior neste takeoff]\n${summary.trim()}`);
    push(
      "assistant",
      "Entendido, vou considerar esse resumo e continuar a partir do estado atual do takeoff.",
    );
  }

  for (const item of history) {
    push(item.role, item.text);
  }
  push("user", prompt);
  return messages;
}

/**
 * Create an `@ai-sdk/anthropic` model pointing at the Convex streaming proxy.
 * Uses `authToken` so `@ai-sdk/anthropic` sends `Authorization: Bearer <JWT>`
 * and refreshes short-lived JWTs automatically before every turn.
 */
export function createProxyAnthropicModel(
  modelId: string,
  runId?: string,
  fetchToken: () => Promise<string> = () => getJwt(),
): LanguageModel {
  const provider = createAnthropic({
    baseURL: `${getConvexSiteUrl().replace(/\/+$/, "")}/takeoff/agent`,
    authToken: fetchToken,
    headers: runId ? { "x-takeoff-run-id": runId } : undefined,
  });
  return provider(modelId);
}

const MIN_STEPS_BETWEEN_MID_RUN_COMPACTIONS = 4;

/**
 * Execute one user message through the multi-step tool loop until the model
 * finishes, hits `maxTurns`, or the user aborts.
 */
export async function runTakeoffAgentTurn(
  options: RunTakeoffAgentOptions,
): Promise<RunTakeoffAgentResult> {
  const model = options.modelOverride ?? createProxyAnthropicModel(options.modelId, options.runId);
  const contextWindowTokens = contextWindowForAgentModel(options.modelId);

  const phase = options.phase;
  const task = phase ? undefined : options.task;
  // a phase or a task works with its own tools; the chat gets all of them
  const offered = phase?.tools ?? task?.tools;
  const tools = buildAiSdkTools(
    options.ctx,
    { onToolStart: options.onToolStart, onToolFinish: options.onToolFinish },
    offered ? AGENT_TOOLS.filter((t) => offered.includes(t.name)) : AGENT_TOOLS,
  );

  const systemText = phase
    ? buildPhaseSystemPrompt(phase.id, options.instructionsExtra)
    : task
      ? task.systemPrompt(options.instructionsExtra)
      : buildAgentSystemPrompt(options.instructionsExtra);
  const messages = transcriptToModelMessages(options.history, options.prompt, options.summary);

  let stepCount = 0;
  let fullText = "";
  let lastPromptTokens = 0;
  let peakPromptTokens = 0;
  let midRunCompactions = 0;
  let lastCompactionStep = -MIN_STEPS_BETWEEN_MID_RUN_COMPACTIONS;
  let streamError: unknown = null;

  const result = streamText({
    model,
    system: {
      role: "system",
      content: systemText,
      providerOptions: {
        anthropic: { cacheControl: { type: "ephemeral" } },
      },
    },
    messages,
    tools,
    maxOutputTokens: options.maxTokensPerTurn,
    stopWhen: stepCountIs(Math.max(1, options.maxTurns)),
    abortSignal: options.abortSignal,
    onError: ({ error }) => {
      streamError = error;
    },
    prepareStep: async ({ messages: stepMessages }) => {
      let working = stepMessages;
      if (stepCount - lastCompactionStep >= MIN_STEPS_BETWEEN_MID_RUN_COMPACTIONS) {
        const compacted = await compactStepMessagesIfNeeded({
          model,
          messages: working,
          contextWindowTokens,
          lastMeasuredPromptTokens: lastPromptTokens,
          abortSignal: options.abortSignal,
        });
        if (compacted.compacted) {
          working = compacted.messages;
          lastCompactionStep = stepCount;
          midRunCompactions += 1;
          lastPromptTokens = compacted.afterTokens;
          options.onContextCompacted?.({
            summarizedCount: compacted.summarizedCount,
            beforeTokens: compacted.beforeTokens,
            afterTokens: compacted.afterTokens,
          });
        }
      }
      return {
        messages: prepareStepMessages(working),
      };
    },
    onStepFinish: ({ usage }) => {
      stepCount += 1;
      const inNoCache = usage.inputTokenDetails?.noCacheTokens ?? 0;
      const inCacheRead = usage.inputTokenDetails?.cacheReadTokens ?? 0;
      const inCacheWrite = usage.inputTokenDetails?.cacheWriteTokens ?? 0;
      const promptTokens = Math.max(usage.inputTokens ?? 0, inNoCache + inCacheRead + inCacheWrite);
      const outputTokens = usage.outputTokens ?? 0;
      if (promptTokens > 0) {
        lastPromptTokens = promptTokens;
        if (promptTokens > peakPromptTokens) peakPromptTokens = promptTokens;
      }
      options.onStepFinish?.({
        stepNumber: stepCount,
        inputTokens: usage.inputTokens ?? 0,
        outputTokens,
        promptTokens,
      });
    },
  });

  try {
    for await (const delta of result.textStream) {
      if (delta) {
        fullText += delta;
        options.onTextDelta?.(delta);
      }
    }
  } catch (err) {
    if (options.abortSignal?.aborted || (err instanceof Error && err.name === "AbortError")) {
      return {
        text: fullText,
        steps: stepCount,
        aborted: true,
        lastPromptTokens,
        peakPromptTokens,
        midRunCompactions,
      };
    }
    throw err;
  }

  if (options.abortSignal?.aborted) {
    return {
      text: fullText,
      steps: stepCount,
      aborted: true,
      lastPromptTokens,
      peakPromptTokens,
      midRunCompactions,
    };
  }

  if (streamError) {
    throw streamError;
  }

  const finishReason = await Promise.resolve(result.finishReason).catch(() => "other");
  const hitTurnLimit =
    finishReason === "tool-calls" || (stepCount >= options.maxTurns && finishReason !== "stop");
  const hitTokenLimit = finishReason === "length";

  return {
    text: fullText,
    steps: stepCount,
    aborted: false,
    finishReason,
    hitTurnLimit,
    hitTokenLimit,
    lastPromptTokens,
    peakPromptTokens,
    midRunCompactions,
  };
}
