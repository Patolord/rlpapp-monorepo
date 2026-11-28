import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import { TRIMMED_IMAGE_STUB } from "./images";
import { prepareStepMessages } from "./promptCache";

/** A turn that looks at the page: the assistant's call and the tool's picture. */
function viewTurn(id: number): ModelMessage[] {
  return [
    {
      role: "assistant",
      content: [{ type: "tool-call", toolCallId: `c${id}`, toolName: "view_page", input: {} }],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: `c${id}`,
          toolName: "view_page",
          output: {
            type: "content",
            value: [
              { type: "file", mediaType: "image/webp", data: { type: "data", data: `IMG${id}` } },
            ],
          },
        },
      ],
    },
  ];
}

const prompt: ModelMessage = { role: "user", content: "Faça o levantamento." };
const opts = { keepLatest: 6, batchTrim: 4 };
/** Message index of the image of view turn `i` (the prompt is message 0). */
const imageAt = (i: number) => 2 + 2 * i;

const cachePoints = (messages: ModelMessage[]): number[] =>
  messages.flatMap((m, i) => (m.providerOptions?.anthropic?.cacheControl ? [i] : []));

/** The loop as the AI SDK runs it: each turn gets what the last one sent plus the new messages. */
function runTurns(turns: number): ModelMessage[][] {
  const sent: ModelMessage[][] = [];
  let history: ModelMessage[] = [prompt];
  for (let i = 0; i < turns; i++) {
    const prepared = prepareStepMessages(history, opts);
    sent.push(prepared);
    history = [...prepared, ...viewTurn(i)];
  }
  return sent;
}

describe("prepareStepMessages", () => {
  it("marks the last message, so the next turn reads the history from the cache", () => {
    expect(cachePoints(prepareStepMessages([prompt]))).toEqual([0]);
  });

  it("never sends more than three marks, whatever earlier turns left on the history", () => {
    for (const prepared of runTurns(30)) {
      const points = cachePoints(prepared);
      expect(points.length).toBeLessThanOrEqual(3);
      expect(points).toContain(prepared.length - 1);
    }
  });

  it("marks the message before the live image window", () => {
    // after 3 view turns nothing is trimmed: the window starts at the first image
    const sent = runTurns(4)[3];
    expect(cachePoints(sent)).toEqual([imageAt(0) - 1, sent.length - 1]);
  });

  it("on the turn a batch trims, also marks the end of what the previous turn sent unchanged", () => {
    // the 11th image arrives on turn index 11: images 0..4 become stubs, the window starts at 5
    const sent = runTurns(12);
    const before = sent[10];
    const after = sent[11];
    expect(JSON.stringify(after[imageAt(4)])).toContain(TRIMMED_IMAGE_STUB);
    expect(JSON.stringify(after[imageAt(5)])).toContain("IMG5");
    expect(cachePoints(after)).toEqual([imageAt(0) - 1, imageAt(5) - 1, after.length - 1]);

    // up to the first mark the history is exactly what the turn before sent and marked
    const shared = imageAt(0) - 1;
    expect(cachePoints(before)).toContain(shared);
    expect(after.slice(0, shared + 1)).toEqual(before.slice(0, shared + 1));
  });

  it("does not change the messages it is given", () => {
    const history = [prompt, ...viewTurn(0)];
    prepareStepMessages(history, opts);
    expect(cachePoints(history)).toEqual([]);
  });
});
