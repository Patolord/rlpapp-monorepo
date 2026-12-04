import { describe, expect, it } from "vitest";
import {
  drivenPasses,
  PASS_ALIVE_MS,
  PASS_HELD_ELSEWHERE,
  passElsewhere,
  passElsewhereNotice,
  passHeldElsewhere,
} from "./elsewhere";
import type { ServerPass } from "./serverDriver";

const NOW = 1_800_000_000_000;

const pass = (over: Partial<ServerPass> = {}): ServerPass => ({
  id: "pass1",
  status: "running",
  instruction: { seq: 2, kind: "run", phase: "marking", attempt: 1 },
  expects: "phaseReport",
  errorMessage: null,
  lastActivityAt: NOW - 10_000,
  ...over,
});

const nobody = { has: () => false };

/** A tab's session storage, which a reload keeps. */
function fakeStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, value);
    },
  };
}

describe("a pass of this takeoff driven somewhere else", () => {
  it("is held while it showed a sign of life in the last minutes", () => {
    expect(passElsewhere(pass(), NOW, nobody)).toEqual({
      kind: "running",
      until: NOW - 10_000 + PASS_ALIVE_MS,
    });
    // one ms before it would count as abandoned
    expect(
      passElsewhere(pass({ lastActivityAt: NOW - PASS_ALIVE_MS + 1 }), NOW, nobody),
    ).toMatchObject({ kind: "running" });
  });

  it("is not held for ever: left with no sign of life, it counts as abandoned", () => {
    // the tab that drove it was closed in the middle of a phase
    expect(passElsewhere(pass({ lastActivityAt: NOW - PASS_ALIVE_MS }), NOW, nobody)).toBeNull();
    expect(passElsewhere(pass({ lastActivityAt: NOW - 3_600_000 }), NOW, nobody)).toBeNull();
  });

  it("is not held when the backend does not tell when it was last driven", () => {
    expect(passElsewhere(pass({ lastActivityAt: undefined }), NOW, nobody)).toBeNull();
  });

  it("is told about, but not held, while it waits for the plan's approval", () => {
    const waiting = pass({
      status: "awaiting_approval",
      instruction: { seq: 3, kind: "approval" },
      expects: "planApproval",
      // however long ago: nobody is driving a pass that waits for a person
      lastActivityAt: NOW - 86_400_000,
    });
    expect(passElsewhere(waiting, NOW, nobody)).toEqual({ kind: "awaiting_approval" });
  });

  it("is nothing to tell when there is no pass, or the pass ended", () => {
    expect(passElsewhere(null, NOW, nobody)).toBeNull();
    for (const status of ["stuck", "stopped", "done", "canceled", "error"] as const) {
      expect(passElsewhere(pass({ status }), NOW, nobody)).toBeNull();
    }
  });

  it("is this tab's own when this tab drove it", () => {
    const mine = { has: (id: string) => id === "pass1" };
    expect(passElsewhere(pass(), NOW, mine)).toBeNull();
    expect(passElsewhere(pass({ status: "awaiting_approval" }), NOW, mine)).toBeNull();
    expect(passElsewhere(pass({ id: "pass2" }), NOW, mine)).toMatchObject({ kind: "running" });
  });

  it("says what is going on, in the user's language", () => {
    expect(passElsewhereNotice({ kind: "running", until: NOW })).toContain(
      "Uma passada deste takeoff está em andamento em outra aba ou sessão.",
    );
    expect(passElsewhereNotice({ kind: "running", until: NOW })).toContain("5 minutos");
    expect(passElsewhereNotice({ kind: "awaiting_approval" })).toContain(
      "aguarda a aprovação do plano",
    );
    expect(PASS_HELD_ELSEWHERE).toContain("em andamento em outra aba ou sessão");
  });
});

describe("the passes a tab drove", () => {
  it("are remembered through a reload of the page, and by that tab only", () => {
    const storage = fakeStorage();
    const before = drivenPasses(() => storage);
    expect(before.has("pass1")).toBe(false);
    before.note("pass1");
    expect(before.has("pass1")).toBe(true);

    // the page reloaded: memory is gone, the tab's storage is not
    const reloaded = drivenPasses(() => storage);
    expect(reloaded.has("pass1")).toBe(true);
    // the pass the reload interrupted is the tab's own: it goes on at once
    expect(passElsewhere(pass(), NOW, reloaded)).toBeNull();

    // another tab has a storage of its own
    const otherTab = drivenPasses(() => fakeStorage());
    expect(otherTab.has("pass1")).toBe(false);
    expect(passElsewhere(pass(), NOW, otherTab)).toMatchObject({ kind: "running" });
  });

  it("keeps only the latest few", () => {
    const storage = fakeStorage();
    const driven = drivenPasses(() => storage);
    for (let i = 1; i <= 12; i++) driven.note(`pass${i}`);
    driven.note("pass5");
    const reloaded = drivenPasses(() => storage);
    expect(reloaded.has("pass12")).toBe(true);
    expect(reloaded.has("pass5")).toBe(true);
    expect(reloaded.has("pass1")).toBe(false);
    expect(JSON.parse(storage.getItem("rlp-takeoff:agent-passes-driven") ?? "[]")).toHaveLength(8);
  });

  it("live in memory where the storage is missing, blocked or unreadable", () => {
    const none = drivenPasses(() => null);
    none.note("pass1");
    expect(none.has("pass1")).toBe(true);

    const blocked = drivenPasses(() => ({
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    }));
    blocked.note("pass2");
    expect(blocked.has("pass2")).toBe(true);

    const garbage = drivenPasses(() => ({ getItem: () => "{not json", setItem: () => {} }));
    expect(garbage.has("pass1")).toBe(false);
    const wrongShape = drivenPasses(() => ({ getItem: () => '{"a":1}', setItem: () => {} }));
    expect(wrongShape.has("a")).toBe(false);
  });
});

describe("asking the backend before a pass starts here", () => {
  const apiWith = (active: ServerPass | null) => {
    const asked: string[] = [];
    return {
      asked,
      api: {
        active: async (takeoffExternalId: string) => {
          asked.push(takeoffExternalId);
          return active;
        },
      },
    };
  };

  it("holds the start while another tab or session drives the pass", async () => {
    const { api, asked } = apiWith(pass());
    expect(await passHeldElsewhere(api, "proj-a", () => NOW, nobody)).toBe(true);
    expect(asked).toEqual(["proj-a"]);
  });

  it("lets the start go on in every other case", async () => {
    const free = async (active: ServerPass | null, driven = nobody) =>
      passHeldElsewhere(apiWith(active).api, "proj-a", () => NOW, driven);
    expect(await free(null)).toBe(false);
    expect(await free(pass({ lastActivityAt: NOW - PASS_ALIVE_MS }))).toBe(false);
    expect(await free(pass({ status: "awaiting_approval" }))).toBe(false);
    expect(await free(pass(), { has: () => true })).toBe(false);
  });

  it("asks nothing for a takeoff with no id yet", async () => {
    const { api, asked } = apiWith(pass());
    expect(await passHeldElsewhere(api, undefined, () => NOW, nobody)).toBe(false);
    expect(asked).toEqual([]);
  });
});
