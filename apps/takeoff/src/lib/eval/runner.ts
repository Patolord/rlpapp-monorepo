/**
 * Runs the built-in AI SDK v7 agent loop for evaluation and records token usage,
 * cache hits, USD cost, duration, and tool telemetry per takeoff.
 *
 * Designed to work both against a live browser-dev tab via the Vite `/mcp` bridge
 * (real pdf.js rendering and Zustand state) and against an in-memory `AgentContext`
 * + `MockLanguageModelV4` in unit tests.
 */

import { createAnthropic } from "@ai-sdk/anthropic";
import {
  DEFAULT_TAKEOFF_AGENT_EFFORT,
  DEFAULT_TAKEOFF_AGENT_MODEL,
  estimateAgentCallCostMicroUsd,
  isTakeoffAgentEffort,
  isTakeoffAgentModelId,
  type TakeoffAgentEffort,
} from "@rlpapp/shared/takeoff/agentModels";
import {
  type JSONSchema7,
  jsonSchema,
  type LanguageModel,
  stepCountIs,
  streamText,
  type ToolSet,
  tool,
} from "ai";
import type { AgentContext } from "../agent/context";
import { AGENT_INSTRUCTIONS, buildAgentSystemPrompt } from "../agent/instructions";
import { prepareStepMessages } from "../agent/llm/promptCache";
import { buildAiSdkTools, toolResultToModelOutput } from "../agent/llm/tools";
import { AGENT_TOOLS } from "../agent/tools";
import type { ToolContent, ToolResult } from "../agent/toolTypes";
import { migrateProject, type Project } from "../types";
import type { EvalRunMetrics } from "./report";

export const DEFAULT_EVAL_PROMPT =
  "Faça o levantamento completo das plantas abertas seguindo o método padrão: leia a memória da empresa, verifique ou calibre as escalas, delimite os ambientes, crie os itens no catálogo/disciplinas corretas, marque todas as contagens e trechos, execute review_takeoff e feche a passada com finish_check antes de concluir.";

export interface EvalAgentOptions {
  /** Model id (e.g. `claude-opus-5-5`, `claude-sonnet-5-5`). */
  model?: string;
  /** Anthropic reasoning effort (`low`, `medium`, `high`). */
  effort?: TakeoffAgentEffort;
  /** Maximum model turns before stopping. */
  maxTurns?: number;
  /** Maximum output tokens per turn. */
  maxTokensPerTurn?: number;
  /** Prompt handed to the agent. */
  prompt?: string;
  /** Optional extra company instructions appended to `AGENT_INSTRUCTIONS`. */
  instructionsExtra?: string;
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
  /** Provide either a local `AgentContext` (tests) or a remote MCP endpoint (`mcpUrl`). */
  ctx?: AgentContext;
  /** Browser-dev Vite bridge endpoint (defaults to `http://localhost:1420/mcp`). */
  mcpUrl?: string;
  /** Progress callback for CLI logging. */
  onProgress?: (line: string) => void;
}

/** One model turn of an eval run: what the agent wrote and the tools it called. */
export interface EvalTranscriptTurn {
  turn: number;
  text: string;
  reasoning?: string;
  tools: { name: string; input: unknown; error?: string }[];
}

export interface EvalAgentRunResult {
  text: string;
  metrics: EvalRunMetrics;
  /** Turn by turn, to read why a run went the way it did. */
  transcript: EvalTranscriptTurn[];
}

/** The text of a failed tool result, or undefined when the call worked. */
function toolErrorText(output: unknown): string | undefined {
  const result = output as Partial<ToolResult> | undefined;
  if (!result?.isError) return undefined;
  const texts = (result.content ?? []).flatMap((item) => (item.type === "text" ? [item.text] : []));
  return texts.join(" ").trim() || "erro";
}

/** The transcript as Markdown, one section per turn. */
export function formatTranscript(
  transcript: EvalTranscriptTurn[],
  metrics: EvalRunMetrics,
): string {
  const effort = metrics.effort ? `, effort ${metrics.effort}` : "";
  const out = [`# Transcrição do agente (${metrics.model}${effort})`, ""];
  for (const turn of transcript) {
    out.push(`## Turno ${turn.turn}`, "");
    if (turn.reasoning?.trim())
      out.push(`> Raciocínio: ${turn.reasoning.trim().replace(/\n+/g, "\n> ")}`, "");
    if (turn.text.trim()) out.push(turn.text.trim(), "");
    for (const call of turn.tools) {
      const failed = call.error ? ` → erro: ${call.error}` : "";
      out.push(`- \`${call.name}\` ${JSON.stringify(call.input ?? {})}${failed}`);
    }
    if (turn.tools.length > 0) out.push("");
  }
  if (metrics.stoppedAtTurnLimit) {
    out.push(
      `Parou no limite de ${metrics.turns} turnos, com o agente ainda chamando ferramentas.`,
      "",
    );
  }
  return out.join("\n");
}

/** Build a `ToolSet` that proxies each `AGENT_TOOLS` call over JSON-RPC to `/mcp`. */
export function buildMcpProxyTools(
  mcpUrl: string,
  onToolCall?: (name: string, result: ToolResult) => void,
  fetchFn: typeof fetch = fetch,
): ToolSet {
  let reqSeq = 1;
  const out: ToolSet = {};

  for (const agentTool of AGENT_TOOLS) {
    out[agentTool.name] = tool({
      description: agentTool.description,
      inputSchema: jsonSchema<Record<string, unknown>>(
        agentTool.inputSchema as unknown as JSONSchema7,
      ),
      execute: async (args): Promise<ToolResult> => {
        const safeArgs = args && typeof args === "object" ? args : {};
        const res = await fetchFn(mcpUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: reqSeq++,
            method: "tools/call",
            params: { name: agentTool.name, arguments: safeArgs },
          }),
        });
        const text = await res.text();
        if (!res.ok) {
          const result: ToolResult = {
            content: [{ type: "text", text: `MCP HTTP ${res.status}: ${text}` }],
            isError: true,
          };
          onToolCall?.(agentTool.name, result);
          return result;
        }
        const parsed = JSON.parse(text) as {
          error?: { message?: string };
          result?: { content?: ToolContent[]; isError?: boolean };
        };
        if (parsed.error) {
          const result: ToolResult = {
            content: [{ type: "text", text: parsed.error.message ?? "MCP error" }],
            isError: true,
          };
          onToolCall?.(agentTool.name, result);
          return result;
        }
        const result: ToolResult = {
          content: parsed.result?.content ?? [],
          isError: parsed.result?.isError,
        };
        onToolCall?.(agentTool.name, result);
        return result;
      },
      toModelOutput: ({ output }) => toolResultToModelOutput(output),
    });
  }

  return out;
}

/** Fetch the current takeoff `Project` JSON from the Vite browser-dev bridge (`GET /__eval/project`). */
export async function fetchDevProject(
  devOrigin: string,
  fetchFn: typeof fetch = fetch,
): Promise<Project> {
  const url = `${devOrigin.replace(/\/+$/, "")}/__eval/project`;
  const res = await fetchFn(url, { method: "GET" });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Falha ao ler o takeoff do navegador (${res.status}): ${text}`);
  }
  return migrateProject(JSON.parse(text));
}

/**
 * Execute the built-in AI SDK v7 agent loop and collect accuracy-ready run metrics
 * (tokens by kind, cache hits, exact estimated USD cost, duration, tool counts).
 */
export async function runEvalAgent(options: EvalAgentOptions): Promise<EvalAgentRunResult> {
  const requestedModelId = options.model ?? DEFAULT_TAKEOFF_AGENT_MODEL;
  const requestedEffort = options.effort ?? DEFAULT_TAKEOFF_AGENT_EFFORT;
  const maxTurns = Math.max(1, options.maxTurns ?? 60);
  const maxTokensPerTurn = Math.max(256, options.maxTokensPerTurn ?? 8192);

  let effectiveModelId = requestedModelId;
  let effectiveEffort: TakeoffAgentEffort = requestedEffort;
  let proxyRunId: string | undefined;
  let sawPolicyHeaderModel = false;

  let model: LanguageModel;
  if (options.modelOverride) {
    model = options.modelOverride;
  } else {
    // @ai-sdk/anthropic rejects passing both authToken and apiKey simultaneously.
    const authOption = options.authToken
      ? { authToken: options.authToken }
      : options.apiKey
        ? { apiKey: options.apiKey }
        : {};
    const baseFetch = options.fetchFn ?? fetch;
    const proxyFetch: typeof fetch | undefined = options.baseURL
      ? async (input, init) => {
          const headers = new Headers(
            init?.headers ?? (input instanceof Request ? input.headers : undefined),
          );
          if (proxyRunId && !headers.has("x-takeoff-run-id")) {
            headers.set("x-takeoff-run-id", proxyRunId);
          }
          const res = await baseFetch(input, { ...init, headers });
          const returnedRunId = res.headers.get("x-takeoff-run-id")?.trim();
          if (returnedRunId) {
            proxyRunId = returnedRunId;
          }
          const returnedModel = res.headers.get("x-takeoff-agent-model")?.trim();
          if (returnedModel) {
            sawPolicyHeaderModel = true;
            if (returnedModel !== effectiveModelId) {
              options.onProgress?.(
                `[proxy] modelo efetivo aplicado pela política: ${returnedModel} (solicitado: ${requestedModelId})`,
              );
              effectiveModelId = returnedModel;
            }
          }
          const returnedEffort = res.headers.get("x-takeoff-agent-effort")?.trim();
          if (returnedEffort && isTakeoffAgentEffort(returnedEffort)) {
            if (returnedEffort !== effectiveEffort) {
              options.onProgress?.(
                `[proxy] esforço efetivo aplicado pela política: ${returnedEffort} (solicitado: ${requestedEffort})`,
              );
              effectiveEffort = returnedEffort;
            }
          }
          return res;
        }
      : options.fetchFn;

    const provider = createAnthropic({
      ...(options.baseURL ? { baseURL: options.baseURL } : {}),
      ...authOption,
      ...(proxyFetch ? { fetch: proxyFetch } : {}),
    });
    model = provider(requestedModelId);
  }

  const toolsCalled: Record<string, number> = {};
  let imagesSent = 0;

  const trackTool = (toolName: string, result?: ToolResult) => {
    toolsCalled[toolName] = (toolsCalled[toolName] ?? 0) + 1;
    if (result) {
      for (const item of result.content) {
        if (item.type === "image") imagesSent += 1;
      }
    }
  };

  let tools: ToolSet;
  if (options.ctx) {
    tools = buildAiSdkTools(options.ctx, {
      onToolStart: ({ toolName, label }) => {
        toolsCalled[toolName] = (toolsCalled[toolName] ?? 0) + 1;
        if (toolName === "view_page") imagesSent += 1;
        options.onProgress?.(`[tool] ${label}`);
      },
      onToolFinish: ({ summary }) => {
        options.onProgress?.(`[done] ${summary}`);
      },
    });
  } else {
    const mcpUrl = options.mcpUrl ?? "http://localhost:1420/mcp";
    tools = buildMcpProxyTools(mcpUrl, (toolName, result) => {
      trackTool(toolName, result);
      options.onProgress?.(`[tool] ${toolName}${result.isError ? " (erro)" : ""}`);
    });
  }

  const systemText = buildAgentSystemPrompt(options.instructionsExtra);
  const startedAt = Date.now();

  let turns = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheCreationTokens = 0;
  let costMicroUsd = 0;
  const transcript: EvalTranscriptTurn[] = [];

  const result = streamText({
    model,
    system: {
      role: "system",
      content: systemText || AGENT_INSTRUCTIONS,
      providerOptions: {
        anthropic: { cacheControl: { type: "ephemeral" } },
      },
    },
    messages: [{ role: "user", content: (options.prompt ?? DEFAULT_EVAL_PROMPT).trim() }],
    tools,
    maxOutputTokens: maxTokensPerTurn,
    stopWhen: stepCountIs(maxTurns),
    providerOptions: {
      anthropic: { effort: requestedEffort },
    },
    prepareStep: ({ messages: stepMessages }) => ({
      messages: prepareStepMessages(stepMessages),
    }),
    onStepFinish: ({ usage, response, text: stepText, reasoningText, toolCalls, toolResults }) => {
      turns += 1;
      if (!sawPolicyHeaderModel && response?.modelId && isTakeoffAgentModelId(response.modelId)) {
        effectiveModelId = response.modelId;
      }
      const outputs = new Map(toolResults.map((r) => [r.toolCallId, r.output as unknown]));
      transcript.push({
        turn: turns,
        text: stepText,
        ...(reasoningText ? { reasoning: reasoningText } : {}),
        tools: toolCalls.map((call) => {
          const error = toolErrorText(outputs.get(call.toolCallId));
          return { name: call.toolName, input: call.input as unknown, ...(error ? { error } : {}) };
        }),
      });
      const said = stepText.replace(/\s+/g, " ").trim();
      if (said)
        options.onProgress?.(`[agente] ${said.length > 300 ? `${said.slice(0, 300)}…` : said}`);

      const inNoCache = usage.inputTokenDetails?.noCacheTokens;
      const inCacheRead = usage.inputTokenDetails?.cacheReadTokens ?? 0;
      const inCacheWrite = usage.inputTokenDetails?.cacheWriteTokens ?? 0;
      const stepInput =
        inNoCache !== undefined
          ? inNoCache
          : Math.max(0, (usage.inputTokens ?? 0) - inCacheRead - inCacheWrite);
      const stepOutput = usage.outputTokens ?? 0;

      inputTokens += stepInput;
      outputTokens += stepOutput;
      cacheReadTokens += inCacheRead;
      cacheCreationTokens += inCacheWrite;
      costMicroUsd += estimateAgentCallCostMicroUsd(effectiveModelId, {
        inputTokens: stepInput,
        outputTokens: stepOutput,
        cacheReadTokens: inCacheRead,
        cacheCreationTokens: inCacheWrite,
      });

      options.onProgress?.(
        `[turno ${turns}] in=${stepInput} out=${stepOutput} cache_r=${inCacheRead} cache_w=${inCacheWrite}`,
      );
    },
  });

  let text = "";
  for await (const delta of result.textStream) {
    text += delta;
  }

  const stoppedAtTurnLimit = turns >= maxTurns && (await result.finishReason) === "tool-calls";
  if (stoppedAtTurnLimit) {
    options.onProgress?.(`Parou no limite de ${maxTurns} turnos, com o agente ainda trabalhando.`);
  }

  const durationMs = Math.max(0, Date.now() - startedAt);

  return {
    text,
    metrics: {
      model: effectiveModelId,
      effort: effectiveEffort,
      turns,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheCreationTokens,
      costMicroUsd,
      durationMs,
      toolsCalled,
      imagesSent,
      ...(stoppedAtTurnLimit ? { stoppedAtTurnLimit } : {}),
    },
    transcript,
  };
}
