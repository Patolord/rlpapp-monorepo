import { api } from "@rlpapp/backend/convex/_generated/api";
import { getFunctionName } from "convex/server";
import { describe, expect, it } from "vitest";
import { watchActiveAgentPass, watchAgentPass } from "./agent-pass-watch";

type Client = Parameters<typeof watchAgentPass>[0];

/**
 * The reactive client as the watch functions use it: `watchQuery` gives a watch whose
 * `onUpdate` tells of each change, and whose `localQueryResult` is the result the client has
 * (undefined before the first one, and a throw when the query failed on the server).
 */
function fakeClient(initial?: unknown) {
  const state = {
    result: initial as unknown,
    error: null as Error | null,
    queries: [] as { name: string; args: unknown }[],
    listeners: new Set<() => void>(),
    unsubscribed: 0,
  };
  const client = {
    watchQuery: (query: never, args: unknown) => {
      state.queries.push({ name: getFunctionName(query), args });
      return {
        onUpdate: (callback: () => void) => {
          state.listeners.add(callback);
          return () => {
            state.unsubscribed++;
            state.listeners.delete(callback);
          };
        },
        localQueryResult: () => {
          if (state.error) throw state.error;
          return state.result;
        },
        journal: () => undefined,
      };
    },
  } as unknown as Client;
  /** The backend changed the result: the client tells every subscriber. */
  const update = (result: unknown, error: Error | null = null) => {
    state.result = result;
    state.error = error;
    for (const listener of [...state.listeners]) listener();
  };
  return { client, state, update };
}

const pass = (seq: number) => ({
  id: "pass1",
  status: "running" as const,
  phase: "reading" as const,
  runs: 1,
  instruction: { seq, kind: "run" as const, phase: "reading" as const, attempt: 1 },
  expects: "phaseReport" as const,
  approvedAt: null,
  errorMessage: null,
  startedAt: 1,
  lastActivityAt: 2,
  endedAt: null,
});

describe("the agent's pass followed through the dashboard's Convex client", () => {
  it("subscribes to the pass and hands over each change", () => {
    const { client, state, update } = fakeClient();
    const seen: unknown[] = [];
    const stop = watchAgentPass(client, "pass1", (p) => seen.push(p));

    expect(state.queries).toEqual([
      { name: getFunctionName(api.takeoffAgentPass.get), args: { passId: "pass1" } },
    ]);
    // nothing known yet: nothing to hand over
    expect(seen).toEqual([]);

    update(pass(1));
    update(pass(2));
    expect(seen).toEqual([pass(1), pass(2)]);

    stop();
    expect(state.unsubscribed).toBe(1);
    expect(state.listeners.size).toBe(0);
  });

  it("hands over at once the pass the client already has", () => {
    // already subscribed elsewhere: `onUpdate` alone would stay silent until the next change
    const { client } = fakeClient(pass(3));
    const seen: unknown[] = [];
    watchAgentPass(client, "pass1", (p) => seen.push(p));
    expect(seen).toEqual([pass(3)]);
  });

  it("reports a query that failed, and goes on when it works again", () => {
    const { client, update } = fakeClient();
    const seen: unknown[] = [];
    const errors: unknown[] = [];
    watchAgentPass(
      client,
      "pass1",
      (p) => seen.push(p),
      (e) => errors.push(e)
    );
    const refused = new Error("Passada do agente não encontrada.");
    update(undefined, refused);
    expect(errors).toEqual([refused]);
    expect(seen).toEqual([]);

    update(pass(1));
    expect(seen).toEqual([pass(1)]);
  });

  it("does not break on a failed query when nobody asked for the error", () => {
    const { client, update } = fakeClient();
    watchAgentPass(client, "pass1", () => undefined);
    expect(() => update(undefined, new Error("boom"))).not.toThrow();
  });

  it("hands over nothing after the subscription ended", () => {
    const { client, state, update } = fakeClient();
    const seen: unknown[] = [];
    const stop = watchAgentPass(client, "pass1", (p) => seen.push(p));
    const listener = [...state.listeners][0];
    stop();
    update(pass(1));
    // a change the client had already queued for this subscriber
    listener();
    expect(seen).toEqual([]);
  });

  it("follows the pass under way for a takeoff, null while there is none", () => {
    const { client, state, update } = fakeClient(null);
    const seen: unknown[] = [];
    const stop = watchActiveAgentPass(client, "proj-a", (p) => seen.push(p));

    expect(state.queries).toEqual([
      {
        name: getFunctionName(api.takeoffAgentPass.active),
        args: { takeoffExternalId: "proj-a" },
      },
    ]);
    // "no pass" is an answer, unlike "not known yet"
    expect(seen).toEqual([null]);

    update(pass(1));
    update(null);
    expect(seen).toEqual([null, pass(1), null]);
    stop();
    expect(state.unsubscribed).toBe(1);
  });
});
