/**
 * One conversation of the agent, run for the eval: a system prompt, an opening message and a
 * set of tools, looped until the model stops by itself or runs out of turns, with what it spent
 * recorded turn by turn. Both ways of running the eval call this: the pass (one conversation per
 * run of a phase, as the app runs it) and the old single conversation with the whole method.
 *
 * It sends what the app's loop sends (lib/agent/llm/run.ts): the system prompt cached, old page
 * images trimmed and cache points placed on the history (`prepareStepMessages`), and the history
 * summarised when it nears the context window (`compactStepMessagesIfNeeded`), without which a
 * long reading would end at the window in the eval and not in the app. The summary's own model
 * call is counted with the conversation's tokens and cost.
 */

import { createAnthropic } from "@ai-sdk/anthropic";
import { errorMessage } from "@rlpapp/shared/errors";
import {
  estimateAgentCallCostMicroUsd,
  isLongContextAgentCall,
  isTakeoffAgentEffort,
  isTakeoffAgentModelId,
  type TakeoffAgentEffort,
} from "@rlpapp/shared/takeoff/agentModels";
import { type LanguageModel, stepCountIs, streamText, type ToolSet, wrapLanguageModel } from "ai";
import { compactStepMessagesIfNeeded, midRunCompactThreshold } from "../agent/llm/compaction";
import { prepareStepMessages } from "../agent/llm/promptCache";
import type { ToolResult } from "../agent/toolTypes";
import { type ConversationEnd, type ConversationUsage, emptyUsage } from "./passMetrics";

/** How the model is reached: directly with a key, through the company's proxy, or a mock. */
export interface ModelAccess {
  /** Direct Anthropic API key (used when `modelOverride` is not provided). */
  apiKey?: string;
  /** Optional custom base URL (e.g. Convex proxy `<site>/takeoff/agent`). */
  baseURL?: string;
  /** Optional bearer token for custom `baseURL` proxies. */
  authToken?: string;
  /** Optional injected AI SDK model for tests. */
  modelOverride?: LanguageModel;
  /** Optional custom fetch used for the Anthropic provider (mainly tests). */
  fetchFn?: typeof fetch;
}

/** One model turn: what the agent wrote and the tools it called. */
export interface EvalTranscriptTurn {
  turn: number;
  text: string;
  reasoning?: string;
  tools: { name: string; input: unknown; error?: string }[];
}

/** A tool call of the conversation, once its turn is over. */
export interface ToolCallSeen {
  name: string;
  input: unknown;
  /** What the tool answered; undefined when the call never ran (a tool that is not offered). */
  result?: ToolResult;
  /** Why it failed, when it did. */
  error?: string;
}

export interface ConversationOptions {
  access: ModelAccess;
  modelId: string;
  effort: TakeoffAgentEffort;
  system: string;
  /** The user message that opens the conversation. */
  prompt: string;
  tools: ToolSet;
  /** Model turns before the conversation is cut. */
  maxTurns: number;
  maxTokensPerTurn: number;
  onProgress?: (line: string) => void;
  /** Each tool call with its result, when the turn that made it ends. */
  onToolCall?: (call: ToolCallSeen) => void;
}

export interface ConversationResult {
  text: string;
  /** The model and effort that ran: the proxy's policy may replace the ones asked for. */
  model: string;
  effort: TakeoffAgentEffort;
  usage: ConversationUsage;
  ended: ConversationEnd;
  /** Why the model call failed, when `ended` is "error". */
  error?: string;
  /** Names of the tools that ran without error, in order. */
  toolsDone: string[];
  transcript: EvalTranscriptTurn[];
}

/** Turns between two summaries of the history, as in the app's loop. */
const MIN_TURNS_BETWEEN_COMPACTIONS = 4;

interface Tokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** The text of a failed tool result, or undefined when the call worked. */
function toolErrorText(result: ToolResult | undefined): string | undefined {
  if (!result?.isError) return undefined;
  const texts = (result.content ?? []).flatMap((item) => (item.type === "text" ? [item.text] : []));
  return texts.join(" ").trim() || "erro";
}

/**
 * The model of one conversation. Through the proxy, the run it opens on the first call is kept
 * for the following ones (`x-takeoff-run-id`), and the model and effort the company's policy
 * applied are read from the answers: they are what the cost is priced with.
 */
function openModel(
  access: ModelAccess,
  requestedModelId: string,
  requestedEffort: TakeoffAgentEffort,
  onProgress?: (line: string) => void,
) {
  let modelId = requestedModelId;
  let effort = requestedEffort;
  let proxyRunId: string | undefined;
  let fromPolicy = false;
  const state = {
    model: access.modelOverride as LanguageModel,
    modelId: () => modelId,
    effort: () => effort,
    /** The model id an answer carried, for when no policy header named it. */
    answeredBy(id: string | undefined) {
      if (!fromPolicy && id && isTakeoffAgentModelId(id)) modelId = id;
    },
  };
  if (access.modelOverride) return state;

  // @ai-sdk/anthropic rejects passing both authToken and apiKey simultaneously.
  const authOption = access.authToken
    ? { authToken: access.authToken }
    : access.apiKey
      ? { apiKey: access.apiKey }
      : {};
  const baseFetch = access.fetchFn ?? fetch;
  const proxyFetch: typeof fetch | undefined = access.baseURL
    ? async (input, init) => {
        const headers = new Headers(
          init?.headers ?? (input instanceof Request ? input.headers : undefined),
        );
        if (proxyRunId && !headers.has("x-takeoff-run-id")) {
          headers.set("x-takeoff-run-id", proxyRunId);
        }
        const res = await baseFetch(input, { ...init, headers });
        const returnedRunId = res.headers.get("x-takeoff-run-id")?.trim();
        if (returnedRunId) proxyRunId = returnedRunId;
        const returnedModel = res.headers.get("x-takeoff-agent-model")?.trim();
        if (returnedModel) {
          fromPolicy = true;
          if (returnedModel !== modelId) {
            onProgress?.(
              `[proxy] modelo efetivo aplicado pela política: ${returnedModel} (solicitado: ${requestedModelId})`,
            );
            modelId = returnedModel;
          }
        }
        const returnedEffort = res.headers.get("x-takeoff-agent-effort")?.trim();
        if (returnedEffort && isTakeoffAgentEffort(returnedEffort) && returnedEffort !== effort) {
          onProgress?.(
            `[proxy] esforço efetivo aplicado pela política: ${returnedEffort} (solicitado: ${requestedEffort})`,
          );
          effort = returnedEffort;
        }
        return res;
      }
    : access.fetchFn;

  const provider = createAnthropic({
    ...(access.baseURL ? { baseURL: access.baseURL } : {}),
    ...authOption,
    ...(proxyFetch ? { fetch: proxyFetch } : {}),
  });
  state.model = provider(requestedModelId);
  return state;
}

/** Run one conversation to its end and report what it spent and how it ended. */
export async function runConversation(options: ConversationOptions): Promise<ConversationResult> {
  const maxTurns = Math.max(1, options.maxTurns);
  const opened = openModel(options.access, options.modelId, options.effort, options.onProgress);
  const usage = emptyUsage();
  const transcript: EvalTranscriptTurn[] = [];
  const toolsDone: string[] = [];
  const startedAt = Date.now();

  const charge = (tokens: Tokens) => {
    usage.inputTokens += tokens.input;
    usage.outputTokens += tokens.output;
    usage.cacheReadTokens += tokens.cacheRead;
    usage.cacheCreationTokens += tokens.cacheWrite;
    const call = {
      inputTokens: tokens.input,
      outputTokens: tokens.output,
      cacheReadTokens: tokens.cacheRead,
      cacheCreationTokens: tokens.cacheWrite,
    };
    const cost = estimateAgentCallCostMicroUsd(opened.modelId(), call);
    usage.costMicroUsd += cost;
    if (isLongContextAgentCall(opened.modelId(), call)) {
      usage.longContextCalls = (usage.longContextCalls ?? 0) + 1;
      usage.longContextCostMicroUsd = (usage.longContextCostMicroUsd ?? 0) + cost;
    }
  };

  // the summary a compaction asks for is a model call of this conversation too
  const summariser: LanguageModel =
    typeof opened.model === "string"
      ? opened.model
      : wrapLanguageModel({
          model: opened.model,
          middleware: {
            wrapGenerate: async ({ doGenerate }) => {
              const res = await doGenerate();
              const cacheRead = res.usage.inputTokens.cacheRead ?? 0;
              const cacheWrite = res.usage.inputTokens.cacheWrite ?? 0;
              charge({
                input:
                  res.usage.inputTokens.noCache ??
                  Math.max(0, (res.usage.inputTokens.total ?? 0) - cacheRead - cacheWrite),
                output: res.usage.outputTokens.total ?? 0,
                cacheRead,
                cacheWrite,
              });
              return res;
            },
          },
        });
  let lastPromptTokens = 0;
  let lastCompactionTurn = -MIN_TURNS_BETWEEN_COMPACTIONS;
  let streamError: unknown = null;

  const result = streamText({
    model: opened.model,
    system: {
      role: "system",
      content: options.system,
      providerOptions: {
        anthropic: { cacheControl: { type: "ephemeral" } },
      },
    },
    messages: [{ role: "user", content: options.prompt.trim() }],
    tools: options.tools,
    maxOutputTokens: Math.max(256, options.maxTokensPerTurn),
    stopWhen: stepCountIs(maxTurns),
    providerOptions: {
      anthropic: { effort: options.effort },
    },
    onError: ({ error }) => {
      streamError = error;
    },
    prepareStep: async ({ messages: stepMessages }) => {
      let working = stepMessages;
      if (usage.turns - lastCompactionTurn >= MIN_TURNS_BETWEEN_COMPACTIONS) {
        const compacted = await compactStepMessagesIfNeeded({
          model: summariser,
          messages: working,
          // the model the proxy actually answers with: its policy may replace the one asked for
          thresholdTokens: midRunCompactThreshold(opened.modelId()),
          lastMeasuredPromptTokens: lastPromptTokens,
        });
        if (compacted.compacted) {
          working = compacted.messages;
          lastCompactionTurn = usage.turns;
          lastPromptTokens = compacted.afterTokens;
          usage.compactions += 1;
          options.onProgress?.(
            `[contexto] ${compacted.summarizedCount} mensagens anteriores resumidas (${compacted.beforeTokens} → ${compacted.afterTokens} tokens estimados)`,
          );
        }
      }
      return { messages: prepareStepMessages(working) };
    },
    onStepFinish: ({ usage: step, response, text, reasoningText, toolCalls, toolResults }) => {
      usage.turns += 1;
      opened.answeredBy(response?.modelId);

      const outputs = new Map(toolResults.map((r) => [r.toolCallId, r.output as ToolResult]));
      const calls: ToolCallSeen[] = toolCalls.map((call) => {
        const output = outputs.get(call.toolCallId);
        const error = output ? toolErrorText(output) : "a chamada não foi executada";
        return {
          name: call.toolName,
          input: call.input as unknown,
          ...(output ? { result: output } : {}),
          ...(error ? { error } : {}),
        };
      });
      for (const call of calls) {
        usage.toolCalls += 1;
        usage.toolsCalled[call.name] = (usage.toolsCalled[call.name] ?? 0) + 1;
        if (call.error) usage.toolErrors += 1;
        else toolsDone.push(call.name);
        usage.imagesSent += (call.result?.content ?? []).filter((c) => c.type === "image").length;
        options.onProgress?.(`[tool] ${call.name}${call.error ? " (erro)" : ""}`);
        options.onToolCall?.(call);
      }
      transcript.push({
        turn: usage.turns,
        text,
        ...(reasoningText ? { reasoning: reasoningText } : {}),
        tools: calls.map(({ name, input, error }) => ({
          name,
          input,
          ...(error ? { error } : {}),
        })),
      });
      const said = text.replace(/\s+/g, " ").trim();
      if (said)
        options.onProgress?.(`[agente] ${said.length > 300 ? `${said.slice(0, 300)}…` : said}`);

      const cacheRead = step.inputTokenDetails?.cacheReadTokens ?? 0;
      const cacheWrite = step.inputTokenDetails?.cacheWriteTokens ?? 0;
      const noCache = step.inputTokenDetails?.noCacheTokens;
      const tokens: Tokens = {
        input: noCache ?? Math.max(0, (step.inputTokens ?? 0) - cacheRead - cacheWrite),
        output: step.outputTokens ?? 0,
        cacheRead,
        cacheWrite,
      };
      charge(tokens);
      const promptTokens = Math.max(
        step.inputTokens ?? 0,
        tokens.input + tokens.cacheRead + tokens.cacheWrite,
      );
      if (promptTokens > 0) lastPromptTokens = promptTokens;
      options.onProgress?.(
        `[turno ${usage.turns}] in=${tokens.input} out=${tokens.output} cache_r=${tokens.cacheRead} cache_w=${tokens.cacheWrite}`,
      );
    },
  });

  let text = "";
  let thrown: unknown = null;
  try {
    for await (const delta of result.textStream) text += delta;
  } catch (e) {
    thrown = e;
  }
  const failure = streamError ?? thrown;

  // as the app tells a phase that finished from one that was cut (store/agentTurn.ts)
  let ended: ConversationEnd;
  if (failure) {
    ended = "error";
  } else {
    const finishReason = await Promise.resolve(result.finishReason).catch(() => "other");
    if (finishReason === "tool-calls" || (usage.turns >= maxTurns && finishReason !== "stop")) {
      ended = "turn_limit";
    } else if (finishReason === "length") {
      ended = "token_limit";
    } else {
      ended = text.trim() ? "completed" : "no_text";
    }
  }
  usage.durationMs = Math.max(0, Date.now() - startedAt);

  return {
    text,
    model: opened.modelId(),
    effort: opened.effort(),
    usage,
    ended,
    ...(failure ? { error: errorMessage(failure, String(failure)) } : {}),
    toolsDone,
    transcript,
  };
}
