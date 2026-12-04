import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerPass } from "./serverDriver";
import { FAILED_READ_MS, type PassWait, SAFETY_READ_MS, waitOnPass } from "./watch";

const pass = (seq: number): ServerPass => ({
  id: "pass1",
  status: "running",
  instruction: seq ? { seq, kind: "run", phase: "reading", attempt: 1 } : null,
  expects: null,
  errorMessage: null,
});

/** A wait for the first instruction, over a subscription the test delivers to by hand. */
function harness(over: Partial<PassWait<number>> = {}) {
  const state = {
    onChange: null as ((pass: ServerPass) => void) | null,
    onError: null as ((error: unknown) => void) | null,
    unsubscribed: 0,
    reads: 0,
  };
  const wait: PassWait<number> = {
    subscribe: (onChange, onError) => {
      state.onChange = onChange;
      state.onError = onError;
      return () => {
        state.unsubscribed++;
      };
    },
    read: async () => {
      state.reads++;
      return pass(0);
    },
    settle: (p) => p.instruction?.seq ?? null,
    timeoutMs: 60_000,
    aborted: () => new Error("aborted"),
    timedOut: () => new Error("timed out"),
    ...over,
  };
  return { state, wait };
}

describe("waiting on the subscription to a pass", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves with what the delivered pass settles, and leaves nothing behind", async () => {
    const { state, wait } = harness();
    const result = waitOnPass(wait);
    state.onChange?.(pass(0));
    state.onChange?.(pass(4));
    // what comes after the wait ended is not looked at
    state.onChange?.(pass(5));
    expect(await result).toBe(4);
    expect(state).toMatchObject({ unsubscribed: 1, reads: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ends the subscription when the pass the client already had settles the wait", async () => {
    let unsubscribed = 0;
    const { wait } = harness({
      subscribe: (onChange) => {
        onChange(pass(2));
        return () => {
          unsubscribed++;
        };
      },
    });
    expect(await waitOnPass(wait)).toBe(2);
    expect(unsubscribed).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("fails with what settle throws", async () => {
    const { state, wait } = harness({
      settle: () => {
        throw new Error("the pass ended");
      },
    });
    const result = waitOnPass(wait);
    state.onChange?.(pass(0));
    await expect(result).rejects.toThrow("the pass ended");
    expect(state.unsubscribed).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not subscribe when the user had already stopped", async () => {
    const abort = new AbortController();
    abort.abort();
    const { state, wait } = harness({ signal: abort.signal });
    await expect(waitOnPass(wait)).rejects.toThrow("aborted");
    expect(state.onChange).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops listening to the signal once the wait ended", async () => {
    const abort = new AbortController();
    const removed = vi.spyOn(abort.signal, "removeEventListener");
    const { state, wait } = harness({ signal: abort.signal });
    const result = waitOnPass(wait);
    state.onChange?.(pass(1));
    expect(await result).toBe(1);
    expect(removed).toHaveBeenCalledWith("abort", expect.any(Function));
    // a Stop after the wait is none of its business
    abort.abort();
    expect(state.unsubscribed).toBe(1);
  });

  it("keeps reading while the subscription is silent, past a read that fails", async () => {
    let reads = 0;
    const { state, wait } = harness({
      read: async () => {
        reads++;
        if (reads === 1) throw new Error("network blip");
        return pass(reads === 2 ? 0 : 7);
      },
    });
    const result = waitOnPass(wait);
    await vi.advanceTimersByTimeAsync(SAFETY_READ_MS);
    // the subscription still stands: one read that failed does not end the wait
    expect(reads).toBe(1);
    await vi.advanceTimersByTimeAsync(SAFETY_READ_MS);
    expect(reads).toBe(2);
    await vi.advanceTimersByTimeAsync(SAFETY_READ_MS);
    expect(await result).toBe(7);
    expect(state.unsubscribed).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reads as often as without a subscription once it failed", async () => {
    let reads = 0;
    const { state, wait } = harness({
      read: async () => {
        reads++;
        return pass(reads < 3 ? 0 : 9);
      },
    });
    const result = waitOnPass(wait);
    state.onError?.(new Error("subscription lost"));
    // told twice, it still reads once
    state.onError?.(new Error("subscription lost"));
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toBe(1);
    await vi.advanceTimersByTimeAsync(FAILED_READ_MS);
    expect(reads).toBe(2);
    await vi.advanceTimersByTimeAsync(FAILED_READ_MS);
    expect(await result).toBe(9);
    expect(state.unsubscribed).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("falls back to reading when the host's subscription cannot even start", async () => {
    const { state, wait } = harness({
      subscribe: () => {
        throw new Error("no client");
      },
      read: async () => pass(3),
    });
    expect(await waitOnPass(wait)).toBe(3);
    expect(state.unsubscribed).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("times out even when ending the subscription throws", async () => {
    const { wait } = harness({
      subscribe: () => () => {
        throw new Error("already closed");
      },
      timeoutMs: 1000,
    });
    const result = waitOnPass(wait);
    const failure = expect(result).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(1000);
    await failure;
    expect(vi.getTimerCount()).toBe(0);
  });
});
