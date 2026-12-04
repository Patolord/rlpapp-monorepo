/**
 * Context window tracking and two-level LLM compaction/summarization for the
 * built-in Takeoff AI agent:
 *
 * 1. **Chat-level compaction (`summarizeChatMessages`)**: folds older user/assistant
 *    messages into a structured Portuguese engineering summary persisted on
 *    `AgentTranscript.summary`, keeping the most recent exchanges verbatim.
 * 2. **Mid-run step compaction (`compactStepMessages`)**: runs inside AI SDK
 *    `prepareStep` when a single long run (e.g. multi-branch VRF) nears the
 *    context window, summarizing earlier tool turns while strictly preserving
 *    Anthropic's `tool_use` / `tool_result` adjacency and user/assistant alternation.
 */

import {
  contextWindowForAgentModel,
  longContextPricingForAgentModel,
} from "@rlpapp/shared/takeoff/agentModels";
import { generateText, type LanguageModel, type ModelMessage } from "ai";
import type { AgentTranscript, TranscriptMessage } from "./transcript";

/** Baseline prompt overhead for `AGENT_INSTRUCTIONS` + all registered tool schemas. */
export const SYSTEM_AND_TOOLS_OVERHEAD_TOKENS = 6_500;
/** Number of recent chat messages preserved verbatim during chat compaction. */
export const KEEP_RECENT_CHAT_MESSAGES = 4;
/** Minimum active messages before manual compaction is offered under normal load. */
export const MIN_MESSAGES_TO_COMPACT = 6;
/** Recent messages preserved verbatim during mid-run step compaction. */
export const KEEP_RECENT_STEP_MESSAGES = 6;

/** Percentage thresholds for UI health badges and proactive actions. */
export const COMPACT_SUGGEST_PCT = 55;
export const NEW_CHAT_SUGGEST_PCT = 80;
export const AUTO_COMPACT_BEFORE_SEND_PCT = 75;
export const MID_RUN_COMPACT_RATIO = 0.72;
/**
 * Share of a model's long-context price threshold (agentModels.ts) a prompt may reach before it
 * is compacted. Past the threshold every token of a request costs the higher rate (Haiku 5.5:
 * five times), and the next step adds its tool results to the prompt, so it compacts with room
 * left. Without this a Haiku run compacted only near the window (144K) and paid the higher rate
 * on every turn between 100K and there.
 */
export const PRICE_TIER_COMPACT_RATIO = 0.85;

/** Prompt tokens at which a model's prompt should be compacted to stay at its normal rates; null with a single rate. */
export function priceTierCompactTokens(modelId: string | undefined): number | null {
  const band = longContextPricingForAgentModel(modelId);
  return band ? Math.round(band.promptTokenThreshold * PRICE_TIER_COMPACT_RATIO) : null;
}

/**
 * Prompt tokens at which a run compacts its earlier turns: near the context window, or below the
 * model's long-context price band when it has one and it comes first.
 */
export function midRunCompactThreshold(modelId: string | undefined): number {
  const byWindow = Math.round(contextWindowForAgentModel(modelId) * MID_RUN_COMPACT_RATIO);
  const byPrice = priceTierCompactTokens(modelId);
  return byPrice === null ? byWindow : Math.min(byWindow, byPrice);
}

export const COMPACT_SUGGEST_MESSAGES = 14;
export const AUTO_COMPACT_MESSAGES = 24;
export const NEW_CHAT_SUGGEST_MESSAGES = 28;

export type ContextHealthLevel = "ok" | "compact_suggested" | "new_chat_suggested";

export interface ChatContextStatus {
  /** Displayed token usage (live step usage while running, else max of baseline & last measured). */
  usedTokens: number;
  /** Estimated tokens that the next turn will start with (system + summary + active chat text). */
  estimatedBaselineTokens: number;
  /** Real prompt token count reported by Anthropic (live or from the last turn), if known. */
  measuredTokens: number | null;
  contextWindowTokens: number;
  /**
   * The model's long-context price band, when it has one: from `promptTokenThreshold` prompt
   * tokens every token of a turn costs `inputMultiplier` times more, so the chat compacts before.
   */
  priceTier: { promptTokenThreshold: number; inputMultiplier: number } | null;
  /** Clamped 0..100 percentage of `contextWindowTokens`. */
  percent: number;
  activeMessages: number;
  compactedCount: number;
  hasSummary: boolean;
  /** Whether there are enough active messages to compact into a summary. */
  canCompact: boolean;
  /** Whether `sendAgentMessage` should auto-compact older history before starting a new run. */
  shouldAutoCompactBeforeSend: boolean;
  health: ContextHealthLevel;
}

const CHARS_PER_TOKEN = 3.6;
const ESTIMATED_IMAGE_TOKENS = 1_600;
const MAX_SERIALIZED_ITEM_CHARS = 900;
const MAX_COMPACTION_INPUT_CHARS = 48_000;

export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/** Rough token estimate for a single AI SDK `ModelMessage` (including tool args/results & images). */
export function estimateModelMessageTokens(msg: ModelMessage): number {
  const content = msg.content;
  if (typeof content === "string") {
    return 12 + estimateTextTokens(content);
  }
  if (!Array.isArray(content)) return 12;

  let tokens = 12;
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    const p = part as Record<string, unknown>;
    if (p.type === "text" && typeof p.text === "string") {
      tokens += estimateTextTokens(p.text);
    } else if (p.type === "file" || p.type === "image" || p.type === "image-data") {
      tokens += ESTIMATED_IMAGE_TOKENS;
    } else if (p.type === "tool-call") {
      tokens += 40 + estimateTextTokens(safeJsonPreview(p.input, 4_000));
    } else if (p.type === "tool-result") {
      const output = p.output as Record<string, unknown> | undefined;
      if (output && output.type === "content" && Array.isArray(output.value)) {
        for (const item of output.value) {
          if (!item || typeof item !== "object") continue;
          const rec = item as Record<string, unknown>;
          if (rec.type === "text" && typeof rec.text === "string") {
            tokens += estimateTextTokens(rec.text);
          } else if (rec.type === "file" || rec.type === "image-data" || rec.type === "image-url") {
            tokens += ESTIMATED_IMAGE_TOKENS;
          }
        }
      } else if (output && typeof output.value === "string") {
        tokens += estimateTextTokens(output.value);
      } else {
        tokens += estimateTextTokens(safeJsonPreview(output, 4_000));
      }
    }
  }
  return tokens;
}

export function estimateModelMessagesTokens(messages: readonly ModelMessage[]): number {
  let total = SYSTEM_AND_TOOLS_OVERHEAD_TOKENS;
  for (const m of messages) {
    total += estimateModelMessageTokens(m);
  }
  return total;
}

export function estimateTranscriptContext(
  transcript: AgentTranscript,
  modelId: string | undefined,
  opts?: { liveContextTokens?: number | null; running?: boolean; instructionsExtra?: string },
): ChatContextStatus {
  const contextWindowTokens = contextWindowForAgentModel(modelId);
  const activeMessages = transcript.messages.length;
  const compactedCount = transcript.compactedCount ?? 0;
  const hasSummary = Boolean(transcript.summary?.trim());

  let estimatedBaselineTokens = SYSTEM_AND_TOOLS_OVERHEAD_TOKENS;
  if (opts?.instructionsExtra) {
    estimatedBaselineTokens += estimateTextTokens(opts.instructionsExtra);
  }
  if (transcript.summary) {
    estimatedBaselineTokens += 40 + estimateTextTokens(transcript.summary);
  }
  for (const m of transcript.messages) {
    if (m.text) estimatedBaselineTokens += 12 + estimateTextTokens(m.text);
    // Count a small allowance for tool summaries so chats full of tool-only turns still register.
    if (m.tools && m.tools.length > 0) {
      estimatedBaselineTokens += m.tools.length * 16;
    }
  }

  const liveTokens =
    opts?.running && opts.liveContextTokens && opts.liveContextTokens > 0
      ? opts.liveContextTokens
      : null;
  const measuredTokens =
    liveTokens ??
    (transcript.lastContextTokens && transcript.lastContextTokens > 0
      ? transcript.lastContextTokens
      : null);

  const usedTokens =
    liveTokens !== null ? liveTokens : Math.max(estimatedBaselineTokens, measuredTokens ?? 0);

  const percent = Math.min(100, Math.round((usedTokens / contextWindowTokens) * 100));
  // past this the model bills every token of a turn at its long-context rates
  const priceTier = longContextPricingForAgentModel(modelId);
  const pricedCompactAt = priceTierCompactTokens(modelId);
  const nearPriceTier = pricedCompactAt !== null && usedTokens >= pricedCompactAt;

  const canCompact =
    activeMessages >= MIN_MESSAGES_TO_COMPACT ||
    (activeMessages >= KEEP_RECENT_CHAT_MESSAGES && (percent >= 45 || nearPriceTier));

  const shouldAutoCompactBeforeSend =
    canCompact &&
    (percent >= AUTO_COMPACT_BEFORE_SEND_PCT ||
      nearPriceTier ||
      activeMessages >= AUTO_COMPACT_MESSAGES);

  let health: ContextHealthLevel = "ok";
  if (percent >= NEW_CHAT_SUGGEST_PCT || activeMessages >= NEW_CHAT_SUGGEST_MESSAGES) {
    health = "new_chat_suggested";
  } else if (
    percent >= COMPACT_SUGGEST_PCT ||
    nearPriceTier ||
    activeMessages >= COMPACT_SUGGEST_MESSAGES
  ) {
    health = "compact_suggested";
  }

  return {
    usedTokens,
    estimatedBaselineTokens,
    measuredTokens,
    contextWindowTokens,
    priceTier,
    percent,
    activeMessages,
    compactedCount,
    hasSummary,
    canCompact,
    shouldAutoCompactBeforeSend,
    health,
  };
}

function safeJsonPreview(value: unknown, maxChars = MAX_SERIALIZED_ITEM_CHARS): string {
  try {
    const raw = typeof value === "string" ? value : JSON.stringify(value);
    if (!raw) return "";
    return raw.length > maxChars ? `${raw.slice(0, maxChars)}…` : raw;
  } catch {
    return "";
  }
}

const CHAT_COMPACTION_SYSTEM = [
  "Você é um assistente de engenharia de climatização (HVAC) resumindo o histórico de uma conversa no RLP Takeoff.",
  "Produza um resumo curto, objetivo e em português do Brasil para preservar o contexto sem desperdiçar tokens.",
  "Mantenha apenas o que ainda importa para os próximos passos:",
  "- Objetivo atual do usuário e sistemas em foco (VRF, dutos, splits, exaustão, ambientes).",
  "- Escalas calibradas, páginas já revisadas e decisões técnicas já acordadas.",
  "- O que já foi lançado no orçamento/planta e o que ficou pendente.",
  "- Correções ou preferências explícitas do usuário.",
  "Use tópicos curtos (máximo 12 linhas). Não invente dados.",
  "O inventário e a fase da passada ficam salvos no takeoff (get_workflow): não os copie para o resumo.",
].join("\n");

const MID_RUN_COMPACTION_SYSTEM = [
  "Você está compactando turnos intermediários de uma execução longa do agente de takeoff HVAC.",
  "Resuma em tópicos objetivos em português do Brasil:",
  "- Quais páginas/regiões já foram inspecionadas e qual escala está válida.",
  "- Quais ambientes, itens, kits, dutos ou sistemas/trechos VRF já foram criados (cite nomes e IDs relevantes).",
  "- Quais partes da tarefa original ainda faltam executar.",
  "Máximo 14 linhas, sem repetir JSON bruto. O estado atual do projeto sempre pode ser conferido com get_takeoff, e o inventário e a fase da passada com get_workflow: não copie o inventário para o resumo.",
].join("\n");

/** Split chat messages into `[toCompact, toKeep]`, keeping recent exchanges verbatim. */
export function splitMessagesForChatCompaction(
  messages: readonly TranscriptMessage[],
  keepRecent = KEEP_RECENT_CHAT_MESSAGES,
): { toCompact: TranscriptMessage[]; toKeep: TranscriptMessage[] } {
  if (messages.length <= 2) {
    return { toCompact: [], toKeep: [...messages] };
  }
  const actualKeep = Math.min(keepRecent, Math.max(2, messages.length - 2));
  const cut = Math.max(1, messages.length - actualKeep);
  return {
    toCompact: messages.slice(0, cut),
    toKeep: messages.slice(cut),
  };
}

function formatChatMessagesForPrompt(
  existingSummary: string | undefined,
  messages: readonly TranscriptMessage[],
): string {
  const parts: string[] = [];
  if (existingSummary?.trim()) {
    parts.push(`Resumo anterior acumulado:\n${existingSummary.trim()}`);
  }
  parts.push("Mensagens a compactar:");
  for (const m of messages) {
    const speaker = m.role === "user" ? "Usuário" : "Assistente";
    const toolLine =
      m.tools && m.tools.length > 0
        ? ` [ferramentas: ${m.tools.map((t) => `${t.toolName}${t.status === "error" ? "(erro)" : ""}`).join(", ")}]`
        : "";
    const text = m.text.trim() || (m.notice?.text ? `(aviso: ${m.notice.text})` : "(sem texto)");
    parts.push(`- ${speaker}${toolLine}: ${text.slice(0, 2_000)}`);
  }
  const joined = parts.join("\n");
  return joined.length > MAX_COMPACTION_INPUT_CHARS
    ? joined.slice(joined.length - MAX_COMPACTION_INPUT_CHARS)
    : joined;
}

function buildFallbackChatSummary(
  existingSummary: string | undefined,
  messages: readonly TranscriptMessage[],
): string {
  const lines: string[] = [];
  if (existingSummary?.trim()) {
    lines.push(existingSummary.trim());
  }
  for (const m of messages.slice(-8)) {
    const label = m.role === "user" ? "Pedido" : "Resposta";
    const snippet = m.text.replace(/\s+/g, " ").trim().slice(0, 220);
    if (snippet) lines.push(`- ${label}: ${snippet}`);
  }
  return lines.join("\n").slice(0, 3_000);
}

/**
 * Summarizes older chat messages via the configured LLM (`generateText`) with a
 * deterministic fallback if the model returns empty output.
 */
export async function summarizeChatMessages(opts: {
  model: LanguageModel;
  existingSummary?: string;
  messagesToCompact: readonly TranscriptMessage[];
  abortSignal?: AbortSignal;
}): Promise<{ summary: string; usedFallback: boolean }> {
  const prompt = formatChatMessagesForPrompt(opts.existingSummary, opts.messagesToCompact);
  try {
    const res = await generateText({
      model: opts.model,
      system: CHAT_COMPACTION_SYSTEM,
      prompt,
      maxOutputTokens: 1_400,
      abortSignal: opts.abortSignal,
    });
    const clean = res.text.trim();
    if (clean) {
      return { summary: clean, usedFallback: false };
    }
  } catch (err) {
    if (opts.abortSignal?.aborted || (err instanceof Error && err.name === "AbortError")) {
      throw err;
    }
  }
  return {
    summary: buildFallbackChatSummary(opts.existingSummary, opts.messagesToCompact),
    usedFallback: true,
  };
}

/**
 * Finds a safe index to split `stepMessages` for mid-run compaction so that:
 * - index 0 (initial user message) is preserved;
 * - at least `keepRecent` trailing messages are preserved;
 * - `stepMessages[cutIndex]` is never a `tool` message (never orphans a `tool_result`).
 */
export function findSafeStepCompactionCut(
  stepMessages: readonly ModelMessage[],
  keepRecent = KEEP_RECENT_STEP_MESSAGES,
): number | null {
  if (stepMessages.length <= keepRecent + 3) return null;
  let cut = stepMessages.length - keepRecent;
  // Walk backward until `stepMessages[cut]` is NOT a `tool` message so we never
  // split an assistant `tool-call` from its matching `tool` result.
  while (cut > 1 && stepMessages[cut]?.role === "tool") {
    cut -= 1;
  }
  // Ensure there are at least 3 messages in the compacted middle slice `[1, cut)`.
  if (cut < 4) return null;
  return cut;
}

function serializeStepMessagesForSummary(messages: readonly ModelMessage[]): string {
  const lines: string[] = [];
  for (const m of messages) {
    if (typeof m.content === "string") {
      const clean = m.content.trim();
      if (clean) lines.push(`${m.role}: ${clean.slice(0, MAX_SERIALIZED_ITEM_CHARS)}`);
      continue;
    }
    if (!Array.isArray(m.content)) continue;
    const chunks: string[] = [];
    for (const part of m.content) {
      if (!part || typeof part !== "object") continue;
      const p = part as Record<string, unknown>;
      if (p.type === "text" && typeof p.text === "string" && p.text.trim()) {
        chunks.push(p.text.trim().slice(0, 600));
      } else if (p.type === "tool-call" && typeof p.toolName === "string") {
        chunks.push(`call:${p.toolName}(${safeJsonPreview(p.input, 260)})`);
      } else if (p.type === "tool-result" && typeof p.toolName === "string") {
        const out = p.output as Record<string, unknown> | undefined;
        let preview = "";
        if (out && typeof out.value === "string") {
          preview = out.value.slice(0, 320);
        } else if (out && out.type === "content" && Array.isArray(out.value)) {
          preview = out.value
            .map((item) => {
              if (!item || typeof item !== "object") return "";
              const rec = item as Record<string, unknown>;
              return rec.type === "text" && typeof rec.text === "string"
                ? rec.text.slice(0, 220)
                : "[imagem]";
            })
            .filter(Boolean)
            .join(" ");
        }
        chunks.push(`result:${p.toolName} => ${preview}`);
      }
    }
    if (chunks.length > 0) {
      lines.push(`${m.role}: ${chunks.join(" | ").slice(0, MAX_SERIALIZED_ITEM_CHARS)}`);
    }
  }
  const joined = lines.join("\n");
  return joined.length > MAX_COMPACTION_INPUT_CHARS
    ? joined.slice(joined.length - MAX_COMPACTION_INPUT_CHARS)
    : joined;
}

export interface StepCompactionResult {
  messages: ModelMessage[];
  compacted: boolean;
  summarizedCount: number;
  beforeTokens: number;
  afterTokens: number;
}

/**
 * Compacts older tool-loop turns inside a single long run when the prompt reaches
 * `thresholdTokens` (`midRunCompactThreshold`). Keeps the initial user request and the
 * most recent steps intact with valid user/assistant alternation.
 */
export async function compactStepMessagesIfNeeded(opts: {
  model: LanguageModel;
  messages: ModelMessage[];
  thresholdTokens: number;
  lastMeasuredPromptTokens: number;
  abortSignal?: AbortSignal;
}): Promise<StepCompactionResult> {
  const estimatedBefore = estimateModelMessagesTokens(opts.messages);
  const currentTokens = Math.max(opts.lastMeasuredPromptTokens, estimatedBefore);
  const threshold = opts.thresholdTokens;

  if (currentTokens < threshold) {
    return {
      messages: opts.messages,
      compacted: false,
      summarizedCount: 0,
      beforeTokens: currentTokens,
      afterTokens: currentTokens,
    };
  }

  const cut = findSafeStepCompactionCut(opts.messages);
  if (cut === null) {
    return {
      messages: opts.messages,
      compacted: false,
      summarizedCount: 0,
      beforeTokens: currentTokens,
      afterTokens: currentTokens,
    };
  }

  const head = opts.messages[0];
  const middle = opts.messages.slice(1, cut);
  const tail = opts.messages.slice(cut);
  const serialized = serializeStepMessagesForSummary(middle);

  let summaryText = "";
  try {
    const res = await generateText({
      model: opts.model,
      system: MID_RUN_COMPACTION_SYSTEM,
      prompt: `Resuma os ${middle.length} turnos anteriores desta execução:\n\n${serialized}`,
      maxOutputTokens: 1_200,
      abortSignal: opts.abortSignal,
    });
    summaryText = res.text.trim();
  } catch (err) {
    if (opts.abortSignal?.aborted || (err instanceof Error && err.name === "AbortError")) {
      throw err;
    }
  }

  if (!summaryText) {
    summaryText = serialized.slice(-2_400);
  }

  const summaryAssistant: ModelMessage = {
    role: "assistant",
    content: `[Resumo compactado de ${middle.length} turnos anteriores desta execução]\n${summaryText}`,
  };

  // Preserve strict Anthropic role alternation between head (user), summary (assistant), and tail[0].
  const bridge: ModelMessage[] =
    tail[0]?.role === "assistant"
      ? [
          summaryAssistant,
          {
            role: "user",
            content:
              "Continue a execução a partir do resumo acima, sem refazer o que já foi criado. Se precisar confirmar IDs ou marcações atuais, consulte get_takeoff; para o inventário e a fase da passada, get_workflow.",
          },
        ]
      : [summaryAssistant];

  const nextMessages: ModelMessage[] = [head, ...bridge, ...tail];
  const afterTokens = estimateModelMessagesTokens(nextMessages);

  return {
    messages: nextMessages,
    compacted: true,
    summarizedCount: middle.length,
    beforeTokens: currentTokens,
    afterTokens,
  };
}
