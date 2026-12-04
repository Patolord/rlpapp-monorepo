import { describe, expect, it } from "vitest";
import { acceptAi, rejectAi } from "../aiReview";
import {
  type AiReviewDecision,
  emptyProject,
  type Item,
  type Measurement,
  migrateProject,
  type Project,
  type Zone,
} from "../types";
import {
  keepReviewLearned,
  MAX_REVIEW_DECISIONS,
  markReviewLearned,
  recordReviewDecisions,
  reviewDigest,
  unlearnedReview,
} from "./reviewLog";

const item = (id: string, name: string, extra: Partial<Item> = {}): Item => ({
  id,
  name,
  kind: "count",
  color: "#fff",
  group: "Bocas de Ar",
  materialPrice: 0,
  laborPrice: 0,
  wastePct: 0,
  system: "Exaustão",
  ...extra,
});

const m = (id: string, extra: Partial<Measurement> = {}): Measurement => ({
  id,
  itemId: "grelha",
  drawingId: "d1",
  page: 0,
  points: [{ x: 1, y: 1 }],
  ai: "suggested",
  ...extra,
});

const z = (id: string, extra: Partial<Zone> = {}): Zone => ({
  id,
  locationId: "l1",
  drawingId: "d1",
  page: 1,
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
  ],
  ai: "suggested",
  ...extra,
});

/** The outline a person drew for a location, away from the markings of the tests. */
const outline = (id: string, locationId: string, at: number): Zone => ({
  id,
  locationId,
  drawingId: "d1",
  page: 0,
  points: [
    { x: at, y: at },
    { x: at + 10, y: at },
    { x: at + 10, y: at + 10 },
  ],
});

const project = (patch: Partial<Project> = {}): Project => ({
  ...emptyProject(),
  name: "Loja Centro",
  client: "Construtora X",
  drawings: [{ id: "d1", path: null, name: "planta.pdf", pages: [] }],
  items: [item("grelha", "Grelha 400x400"), item("difusor", "Difusor 300")],
  locations: [
    { id: "l1", name: "Apto 101", color: "#fff" },
    { id: "l2", name: "Apto 102", color: "#fff" },
  ],
  zones: [outline("o1", "l1", 100), outline("o2", "l2", 200)],
  ...patch,
});

/** One edit of a person, as the store's commit records it. */
const edit = (before: Project, mutate: (p: Project) => Project, byAgent = false): Project =>
  recordReviewDecisions(before, mutate(before), { byAgent, kitName: () => "Kit Split 12k" });

const decisions = (p: Project): AiReviewDecision[] => p.aiReviewLog?.decisions ?? [];

describe("recordReviewDecisions", () => {
  it("records an accepted suggestion with what it was and where", () => {
    const before = project({ measurements: [m("a", { locationId: "l1" })] });
    const after = edit(before, (p) => acceptAi(p, ["a"]));
    expect(decisions(after)).toEqual([
      {
        kind: "accepted",
        subject: "item",
        name: "Grelha 400x400",
        discipline: "Exaustão",
        location: "Apto 101",
        drawing: "planta.pdf",
        page: 1,
        count: 1,
      },
    ]);
  });

  it("records a discarded suggestion although the marking is gone", () => {
    const before = project({ measurements: [m("a", { locationId: "l2" }), m("b")] });
    const after = edit(before, (p) => rejectAi(p, ["a"]));
    expect(after.measurements.map((x) => x.id)).toEqual(["b"]);
    expect(decisions(after)).toMatchObject([
      { kind: "discarded", subject: "item", name: "Grelha 400x400", location: "Apto 102" },
    ]);
  });

  it("records a redrawn suggestion as edited, with the geometry as what changed", () => {
    const before = project({ measurements: [m("a")] });
    const after = edit(before, (p) => ({
      ...p,
      measurements: p.measurements.map((x) => ({
        ...x,
        points: [{ x: 5, y: 5 }],
        ai: "edited" as const,
      })),
    }));
    expect(decisions(after)).toMatchObject([{ kind: "edited", change: "geometry", count: 1 }]);
  });

  it("records what was changed on a suggestion still waiting: line, quantity, location", () => {
    const before = project({ measurements: [m("a"), m("b"), m("c")] });
    const after = edit(before, (p) => ({
      ...p,
      measurements: [
        { ...p.measurements[0], itemId: "difusor" },
        { ...p.measurements[1], repeat: 3 },
        { ...p.measurements[2], locationId: "l2" },
      ],
    }));
    expect(decisions(after)).toMatchObject([
      { kind: "edited", name: "Grelha 400x400", change: "line", to: "Difusor 300" },
      { kind: "edited", change: "quantity" },
      { kind: "edited", change: "location", to: "Apto 102" },
    ]);
    expect(after.aiReviewLog?.touched).toEqual(["a", "b", "c"]);
  });

  it("does not count a corrected suggestion again as accepted as drawn", () => {
    const before = project({ measurements: [m("a"), m("b")] });
    const swapped = edit(before, (p) => ({
      ...p,
      measurements: [{ ...p.measurements[0], itemId: "difusor" }, p.measurements[1]],
    }));
    const after = edit(swapped, (p) => acceptAi(p));
    expect(decisions(after).map((d) => [d.kind, d.name, d.count])).toEqual([
      ["edited", "Grelha 400x400", 1],
      ["accepted", "Grelha 400x400", 1],
    ]);
    // decided now: no longer remembered as changed while waiting
    expect(after.aiReviewLog?.touched).toBeUndefined();
  });

  it("records the outline of a location, and a proposal accepted or discarded", () => {
    const withZone = project({ zones: [z("z1")] });
    expect(decisions(edit(withZone, (p) => rejectAi(p, ["z1"])))).toMatchObject([
      { kind: "discarded", subject: "location", name: "Apto 101", page: 2 },
    ]);

    const proposal = { id: "p1", kind: "delete_items" as const, itemIds: ["difusor"] };
    const withProposal = project({ aiProposals: [proposal] });
    expect(decisions(edit(withProposal, (p) => rejectAi(p, ["p1"])))).toMatchObject([
      { kind: "discarded", subject: "proposal", name: "delete line Difusor 300" },
    ]);
    expect(decisions(edit(withProposal, (p) => acceptAi(p, ["p1"])))).toMatchObject([
      { kind: "accepted", subject: "proposal", name: "delete line Difusor 300" },
    ]);
  });

  it("names a duct run, a VRF run and a kit, and counts a kit run once", () => {
    const before = project({
      measurements: [
        m("k1", { linkId: "run1", kitId: "kit1" }),
        m("k2", { linkId: "run1", kitId: "kit1", itemId: "difusor" }),
        m("d", { duct: {} as Measurement["duct"] }),
        m("v", { vrf: {} as Measurement["vrf"] }),
      ],
    });
    const after = edit(before, (p) => ({
      ...p,
      measurements: [],
      aiRejected: (p.aiRejected ?? 0) + 4,
    }));
    expect(decisions(after).map((d) => [d.subject, d.name, d.count])).toEqual([
      ["kit", "Kit Split 12k", 1],
      ["duct", "Grelha 400x400", 1],
      ["vrf", "Grelha 400x400", 1],
    ]);
  });

  it("adds identical decisions into one entry with a count", () => {
    const before = project({
      measurements: [
        m("a", { locationId: "l1" }),
        m("b", { locationId: "l1" }),
        m("c", { locationId: "l2" }),
      ],
    });
    const first = edit(before, (p) => rejectAi(p, ["a"]));
    const after = edit(first, (p) => rejectAi(p));
    expect(decisions(after).map((d) => [d.location, d.count])).toEqual([
      ["Apto 101", 2],
      ["Apto 102", 1],
    ]);
  });

  it("ignores the agent's own edits and markings removed without a decision", () => {
    const before = project({ measurements: [m("a"), m("b")] });
    // the agent corrects its own suggestion in place
    const byAgent = edit(
      before,
      (p) => ({ ...p, measurements: [{ ...p.measurements[0], itemId: "difusor" }] }),
      true,
    );
    expect(byAgent.aiReviewLog).toBeUndefined();
    // a drawing removed takes its suggestions with it: nobody discarded them
    const removed = edit(before, (p) => ({ ...p, measurements: [] }));
    expect(removed.aiReviewLog).toBeUndefined();
    // a person's own markings are no review at all
    const own = project({ measurements: [m("x", { ai: undefined })] });
    expect(edit(own, (p) => ({ ...p, measurements: [] })).aiReviewLog).toBeUndefined();
  });

  it("does not take a location that left the takeoff for markings moved by the person", () => {
    // the only outline of Apto 101 is a suggestion: discarding it drops the location, and the
    // suggestions assigned to it lose the assignment by themselves
    const before = project({
      zones: [z("z1"), outline("o2", "l2", 200)],
      measurements: [m("a", { locationId: "l1" })],
    });
    const after = edit(before, (p) => rejectAi(p, ["z1"]));
    expect(after.measurements[0].locationId).toBeUndefined();
    expect(decisions(after)).toMatchObject([{ kind: "discarded", subject: "location" }]);
    expect(decisions(after)).toHaveLength(1);
    expect(after.aiReviewLog?.touched).toBeUndefined();
  });

  it("returns the same takeoff when the edit decided nothing", () => {
    const before = project({ measurements: [m("a")] });
    const renamed = { ...before, name: "Outro nome" };
    expect(recordReviewDecisions(before, renamed)).toBe(renamed);
  });

  it("keeps at most the cap of entries, dropping what was learned from first", () => {
    const log = {
      decisions: Array.from({ length: MAX_REVIEW_DECISIONS }, (_, i) => ({
        kind: "discarded" as const,
        subject: "item" as const,
        name: `Linha ${i}`,
        count: 2,
        ...(i === 5 ? { learned: 2 } : {}),
      })),
    };
    const before = project({ measurements: [m("a"), m("b")], aiReviewLog: log });
    const once = edit(before, (p) => rejectAi(p, ["a"]));
    expect(decisions(once)).toHaveLength(MAX_REVIEW_DECISIONS);
    // the entry already learned from left, not the oldest
    expect(decisions(once).some((d) => d.name === "Linha 5")).toBe(false);
    expect(decisions(once)[0].name).toBe("Linha 0");
    expect(once.aiReviewLog?.dropped).toBe(2);

    // with nothing learned, the oldest leaves
    const again = edit(once, (p) => acceptAi(p, ["b"]));
    expect(decisions(again)).toHaveLength(MAX_REVIEW_DECISIONS);
    expect(decisions(again)[0].name).toBe("Linha 1");
    expect(again.aiReviewLog?.dropped).toBe(4);
  });
});

describe("the review log in the takeoff file", () => {
  it("survives a JSON round trip", () => {
    const before = project({ measurements: [m("a"), m("b")] });
    const after = edit(before, (p) => rejectAi(p, ["a"]));
    const reopened = migrateProject(JSON.parse(JSON.stringify(after)));
    expect(reopened.aiReviewLog).toEqual(after.aiReviewLog);
    expect(reviewDigest(reopened)).toBe(reviewDigest(after));
  });

  it("leaves a file saved before the log existed as it was", () => {
    const old = JSON.parse(JSON.stringify(project({ measurements: [m("a")], aiRejected: 2 })));
    const opened = migrateProject(old);
    expect("aiReviewLog" in opened).toBe(false);
    expect(opened.measurements).toEqual(old.measurements);
    expect(reviewDigest(opened)).toBeNull();
    expect(unlearnedReview(opened.aiReviewLog)).toEqual({ decisions: 0, corrections: 0 });
  });
});

describe("markReviewLearned", () => {
  const reviewed = (): Project => {
    const before = project({ measurements: [m("a"), m("b"), m("c"), m("d")] });
    return edit(before, (p) => rejectAi(p, ["a", "b"]));
  };

  it("marks what the run read, and leaves what was decided while it ran", () => {
    const read = reviewed();
    const during = edit(read, (p) => rejectAi(p, ["c"]));
    const after = markReviewLearned(during, read.aiReviewLog);
    expect(decisions(after)).toMatchObject([{ count: 3, learned: 2 }]);
    expect(unlearnedReview(after.aiReviewLog)).toEqual({ decisions: 1, corrections: 1 });
  });

  it("returns the same takeoff when there is nothing to mark", () => {
    const p = reviewed();
    const marked = markReviewLearned(p, p.aiReviewLog);
    expect(markReviewLearned(marked, p.aiReviewLog)).toBe(marked);
    expect(markReviewLearned(project(), undefined)).toEqual(project());
  });

  it("stays learned across an undo, which only takes back its own decision", () => {
    const read = reviewed();
    const more = edit(read, (p) => rejectAi(p, ["c"]));
    const learned = markReviewLearned(more, more.aiReviewLog);
    // undo goes back to `read`, the state before the third discard
    const undone = keepReviewLearned(read, learned);
    expect(decisions(undone)).toMatchObject([{ count: 2, learned: 2 }]);
    expect(unlearnedReview(undone.aiReviewLog).decisions).toBe(0);
  });
});

describe("reviewDigest", () => {
  it("groups the decisions by kind and subject, the most frequent first, with where", () => {
    let p = project({
      measurements: [
        m("a", { locationId: "l1" }),
        m("b", { locationId: "l2" }),
        m("c", { locationId: "l2" }),
        m("d", { itemId: "difusor" }),
        m("e", { itemId: "difusor", locationId: "l1" }),
        m("f", { itemId: "difusor", locationId: "l1" }),
      ],
    });
    p = edit(p, (x) => rejectAi(x, ["a", "b", "c"]));
    p = edit(p, (x) => rejectAi(x, ["d"]));
    p = edit(p, (x) => ({
      ...x,
      measurements: x.measurements.map((y) => (y.id === "e" ? { ...y, itemId: "grelha" } : y)),
    }));
    p = edit(p, (x) => acceptAi(x));

    expect(reviewDigest(p)).toBe(
      [
        'Review of the AI suggestions on the takeoff "Loja Centro" (client: Construtora X).',
        "Decisions of the estimator not learned from yet: 6 (4 discarded, 1 corrected before being kept, 1 accepted as drawn).",
        "",
        "Discarded (4)",
        '- 3× line "Grelha 400x400" [Exaustão] (in Apto 101, Apto 102, on planta.pdf p.1)',
        '- 1× line "Difusor 300" [Exaustão] (on planta.pdf p.1)',
        "",
        "Corrected before being kept (1)",
        '- 1× line "Difusor 300" [Exaustão]: line swapped for "Grelha 400x400" (in Apto 101, on planta.pdf p.1)',
        "",
        "Accepted as drawn (1)",
        '- 1× line "Difusor 300" [Exaustão] (in Apto 101, on planta.pdf p.1)',
      ].join("\n"),
    );
  });

  it("leaves out what was learned from, and is null when nothing is new", () => {
    const before = project({ measurements: [m("a"), m("b"), m("c", { itemId: "difusor" })] });
    const first = edit(before, (p) => rejectAi(p, ["a", "b"]));
    const learned = markReviewLearned(first, first.aiReviewLog);
    expect(reviewDigest(learned)).toBeNull();
    const more = edit(learned, (p) => rejectAi(p, ["c"]));
    const digest = reviewDigest(more) ?? "";
    expect(digest).toContain("not learned from yet: 1 (1 discarded)");
    expect(digest).toContain("Difusor 300");
    expect(digest).not.toContain("Grelha 400x400");
  });

  it("stays short on a long review: the smaller groups are summed in one line", () => {
    const names = Array.from({ length: 30 }, (_, i) => `Linha ${String(i).padStart(2, "0")}`);
    const before = project({
      items: names.map((name, i) => item(`i${i}`, name)),
      measurements: names.map((_, i) => m(`m${i}`, { itemId: `i${i}` })),
    });
    const digest = reviewDigest(edit(before, (p) => rejectAi(p))) ?? "";
    expect(digest.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(13);
    expect(digest).toContain("- 18× in 18 smaller groups not listed");
  });
});
