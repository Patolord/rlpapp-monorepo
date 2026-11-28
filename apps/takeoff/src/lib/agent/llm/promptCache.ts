/**
 * What the agent loop sends on each turn (`prepareStep`): the history with old page images
 * trimmed (`images.ts`) and Anthropic prompt-cache points on it.
 *
 * Without a cache point on the conversation only the system prompt and the tool definitions
 * are cached, and the whole history is billed at full price on every turn. Three points go on
 * the messages (Anthropic allows four, the system prompt has the other):
 *
 * - the last message, so the next turn reads everything up to here from the cache;
 * - the message before the live image window, the end of what the next batch trim leaves alone;
 * - on the turn a batch trims, the message before where the window started until then: the
 *   longest part of the history that is still what the previous turn sent.
 *
 * The AI SDK carries the messages returned here into the next turn, marks included, so the
 * old marks are cleared first: past four, the provider drops the newest ones without a word,
 * and the newest is the one that matters.
 */

import type { ModelMessage } from "ai";
import { type TrimImagesOptions, trimHistoryImages } from "./images";

const isMarked = (message: ModelMessage): boolean =>
  message.providerOptions?.anthropic?.cacheControl != null;

function withCachePoint(message: ModelMessage): ModelMessage {
  return {
    ...message,
    providerOptions: {
      ...message.providerOptions,
      anthropic: { ...message.providerOptions?.anthropic, cacheControl: { type: "ephemeral" } },
    },
  } as ModelMessage;
}

function withoutCachePoint(message: ModelMessage): ModelMessage {
  const { cacheControl: _, ...anthropic } = message.providerOptions?.anthropic ?? {};
  return { ...message, providerOptions: { ...message.providerOptions, anthropic } } as ModelMessage;
}

/** The messages for one turn: old images trimmed in batches, cache points placed. */
export function prepareStepMessages(
  messages: ModelMessage[],
  opts: TrimImagesOptions = {},
): ModelMessage[] {
  const { messages: trimmed, windowStarts } = trimHistoryImages(messages, opts);
  const points = new Set([trimmed.length - 1, ...windowStarts.map((start) => start - 1)]);
  return trimmed.map((message, index) => {
    if (points.has(index)) return isMarked(message) ? message : withCachePoint(message);
    return isMarked(message) ? withoutCachePoint(message) : message;
  });
}
