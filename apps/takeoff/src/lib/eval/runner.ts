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
import { AGENT_INSTRUCTIONS } from "../agent/instructions";
import { trimHistoryImages } from "../agent/llm/images";
import { buildAgentSystemPrompt } from "../agent/llm/run";
import { buildAiSdkTools, toolResultToModelOutput } from "../agent/llm/tools";
import { AGENT_TOOLS } from "../agent/tools";
import type { ToolContent, ToolResult } from "../agent/toolTypes";
import { migrateProject, type Project } from "../types";
import type { EvalRunMetrics } from "./report";

export const DEFAULT_EVAL_PROMPT =
  "Faça o levantamento completo das plantas abertas seguindo o método padrão: leia a memória da empresa, verifique ou calibre as escalas, delimite os ambientes, crie os itens no catálogo/disciplinas corretas, marque todas as contagens e trechos e execute review_takeoff antes de concluir.";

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
  /** Provide either a local `AgentContext` (tests) or a remote MCP endpoint (`mcpUrl`). */
  ctx?: AgentContext;
  /** Browser-dev Vite bridge endpoint (defaults to `http://127.0.0.1:1420/mcp`). */
  mcpUrl?: string;
  /** Progress callback for CLI logging. */
  onProgress?: (line: string) => void;
}

export interface EvalAgentRunResult {
  text: string;
  metrics: EvalRunMetrics;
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
  const modelId = options.model ?? DEFAULT_TAKEOFF_AGENT_MODEL;
  const effort = options.effort ?? DEFAULT_TAKEOFF_AGENT_EFFORT;
  const maxTurns = Math.max(1, options.maxTurns ?? 60);
  const maxTokensPerTurn = Math.max(256, options.maxTokensPerTurn ?? 8192);

  let model: LanguageModel;
  if (options.modelOverride) {
    model = options.modelOverride;
  } else {
    const provider = createAnthropic({
      ...(options.baseURL ? { baseURL: options.baseURL } : {}),
      ...(options.authToken ? { authToken: options.authToken } : {}),
      ...(options.apiKey ? { apiKey: options.apiKey } : {}),
    });
    model = provider(modelId);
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
    const mcpUrl = options.mcpUrl ?? "http://127.0.0.1:1420/mcp";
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
      anthropic: { effort },
    },
    prepareStep: ({ messages: stepMessages }) => {
      const { messages: trimmed } = trimHistoryImages(stepMessages);
      return { messages: trimmed };
    },
    onStepFinish: ({ usage }) => {
      turns += 1;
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

      options.onProgress?.(
        `[turno ${turns}] in=${stepInput} out=${stepOutput} cache_r=${inCacheRead} cache_w=${inCacheWrite}`,
      );
    },
  });

  let text = "";
  for await (const delta of result.textStream) {
    text += delta;
  }

  const durationMs = Math.max(0, Date.now() - startedAt);
  const costMicroUsd = estimateAgentCallCostMicroUsd(modelId, {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheCreationTokens,
  });

  return {
    text,
    metrics: {
      model: modelId,
      effort,
      turns,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheCreationTokens,
      costMicroUsd,
      durationMs,
      toolsCalled,
      imagesSent,
    },
  };
}
