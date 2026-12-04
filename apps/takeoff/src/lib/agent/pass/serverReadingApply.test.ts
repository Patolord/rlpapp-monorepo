import type { ServerReadingMerge } from "@rlpapp/shared/takeoff/agentServerReading";
import { describe, expect, it } from "vitest";
import { emptyProject, type Project } from "../../types";
import { cellsIn, viewedCells, withViewedCells } from "../viewedCells";
import { MAX_INVENTORY_ENTRIES, passStep, startPass, updateInventory } from "../workflow";
import { passPhase } from "./phases";
import { phaseKickoff } from "./runner";
import {
  applyServerReading,
  giveUpServerReading,
  type SentPage,
  serverReadingKickoff,
} from "./serverReadingApply";

const size = { w: 1000, h: 800 };
const takeoff = (): Project => ({
  ...emptyProject(),
  drawings: [
    { id: "d1", path: "a.pdf", name: "Térreo.pdf", pages: [] },
    { id: "d2", path: "b.pdf", name: "Cobertura.pdf", pages: [] },
  ],
});
const sent: SentPage[] = [
  { drawingId: "d1", page: 0, size },
  { drawingId: "d1", page: 1, size },
  { drawingId: "d2", page: 0, size },
];
const ref = (drawingKey: string, page: number) => ({
  drawingKey,
  drawingName: drawingKey === "d1" ? "Térreo.pdf" : "Cobertura.pdf",
  page,
});
const merge = (over: Partial<ServerReadingMerge> = {}): ServerReadingMerge => ({
  entries: [
    {
      source: "Quadro: SS-05 split 12.000 BTU",
      quantity: 3,
      origin: { drawingKey: "d1", page: 0, region: { x: 40, y: 60, w: 300, h: 20 } },
      alsoOn: [2],
    },
    { source: "Chamada: grelha 50x30", origin: { drawingKey: "d2", page: 0 }, alsoOn: [] },
  ],
  dropped: 0,
  notes: "Térreo.pdf, página 1: escala escrita 1:50.",
  read: [ref("d1", 0), ref("d1", 1), ref("d2", 0)],
  outOfScope: [],
  failed: [],
  ...over,
});
const wholePage = cellsIn(size, [{ x: 0, y: 0, ...size }]);
const seenWhole = (project: Project, drawingId: string, page: number) =>
  viewedCells(project, drawingId, page, size)?.every((byte, i) => byte === wholePage[i]) ?? false;

describe("the server's reading applied to the takeoff", () => {
  it("records the entries with where each was read, marks the pages seen and closes the reading", () => {
    const applied = applyServerReading(takeoff(), merge(), sent, 42);
    expect(applied).toMatchObject({ entries: 2, read: 3, unread: 0, closed: true });
    const workflow = applied.project.aiWorkflow;
    expect(workflow?.inventory).toEqual([
      {
        id: expect.any(String),
        source: "Quadro: SS-05 split 12.000 BTU",
        quantity: 3,
        origin: { drawingId: "d1", page: 0, region: { x: 40, y: 60, w: 300, h: 20 } },
      },
      {
        id: expect.any(String),
        source: "Chamada: grelha 50x30",
        origin: { drawingId: "d2", page: 0 },
      },
    ]);
    // where else an entry is written is not a note: a note would mark the entry as explained
    expect(workflow?.inventory.every((e) => e.note === undefined)).toBe(true);
    for (const page of sent)
      expect(seenWhole(applied.project, page.drawingId, page.page)).toBe(true);
    expect(workflow?.handoffs?.reading).toBe("Térreo.pdf, página 1: escala escrita 1:50.");
    expect(workflow?.serverReading).toEqual({ at: 42, read: 3, unread: [] });
    // the reading's exit holds: the pass goes on to the plan
    expect(passStep(applied.project)).toMatchObject({ kind: "phase", phase: "planning" });
  });

  it("counts a page the server found out of scope as read, with the reason in the note", () => {
    const notes = "Notas.\n\nPáginas fora do escopo:\n- Cobertura.pdf, página 1: elétrica";
    const applied = applyServerReading(
      takeoff(),
      merge({
        entries: merge().entries.slice(0, 1),
        notes,
        outOfScope: [{ ...ref("d2", 0), reason: "elétrica" }],
      }),
      sent,
      1,
    );
    expect(applied.closed).toBe(true);
    expect(seenWhole(applied.project, "d2", 0)).toBe(true);
    expect(applied.project.aiWorkflow?.handoffs?.reading).toBe(notes);
  });

  it("keeps the reading open when a page failed: not seen, no handoff, the notes kept for the conversation", () => {
    const applied = applyServerReading(
      takeoff(),
      merge({
        entries: merge().entries.slice(0, 1),
        read: [ref("d1", 0), ref("d1", 1)],
        failed: [{ ...ref("d2", 0), error: "O modelo respondeu com erro (HTTP 529)." }],
      }),
      sent,
      42,
    );
    expect(applied).toMatchObject({ entries: 1, read: 2, unread: 1, closed: false });
    expect(seenWhole(applied.project, "d1", 1)).toBe(true);
    expect(viewedCells(applied.project, "d2", 0, size)).toBeNull();
    const workflow = applied.project.aiWorkflow;
    expect(workflow?.handoffs).toBeUndefined();
    expect(workflow?.serverReading).toEqual({
      at: 42,
      read: 2,
      unread: [{ drawingId: "d2", page: 0 }],
      notes: "Térreo.pdf, página 1: escala escrita 1:50.",
    });
    expect(passStep(applied.project)).toMatchObject({ kind: "phase", phase: "reading" });

    // the reading conversation is told what is on the takeoff and what is left
    const kickoff = phaseKickoff(passPhase("reading"), 1, [], applied.project);
    expect(kickoff).toContain("A leitura no servidor já leu 2 página(s)");
    expect(kickoff).toContain("- Cobertura.pdf, página 1");
    expect(kickoff).toContain("escala escrita 1:50");
    // and only that conversation: the plan's kickoff does not repeat it
    expect(phaseKickoff(passPhase("planning"), 1, [], applied.project)).not.toContain("servidor");
  });

  it("keeps the reading open when a drawing was not sent, entries were left out or nothing was found", () => {
    // a drawing added while the server read
    const grown = {
      ...takeoff(),
      drawings: [...takeoff().drawings, { id: "d3", path: "c.pdf", name: "c.pdf", pages: [] }],
    };
    expect(applyServerReading(grown, merge(), sent, 1).closed).toBe(false);
    // more entries than the inventory holds
    expect(applyServerReading(takeoff(), merge({ dropped: 3 }), sent, 1).closed).toBe(false);
    // every page read and nothing on them
    const empty = applyServerReading(takeoff(), merge({ entries: [] }), sent, 1);
    expect(empty).toMatchObject({ entries: 0, read: 3, unread: 0, closed: false });
    expect(passStep(empty.project)).toMatchObject({ kind: "phase", phase: "reading" });
  });

  it("drops what was read on a drawing that left the takeoff meanwhile", () => {
    const smaller = { ...takeoff(), drawings: takeoff().drawings.slice(0, 1) };
    const applied = applyServerReading(smaller, merge(), sent, 1);
    expect(applied).toMatchObject({ entries: 1, read: 2, unread: 0, closed: true });
    expect(applied.project.aiWorkflow?.viewed).not.toHaveProperty("d2");
  });

  it("adds to what the browser already saw and never passes the inventory's size", () => {
    let project = startPass(takeoff());
    // half of a page seen in the browser before
    project = withViewedCells(
      project,
      "d2",
      0,
      size,
      cellsIn(size, [{ x: 0, y: 0, w: 500, h: 800 }]),
    );
    project = updateInventory(
      project,
      Array.from({ length: MAX_INVENTORY_ENTRIES - 1 }, (_, i) => ({
        source: `Quadro: linha ${i}`,
      })),
    ).project;
    const applied = applyServerReading(project, merge({ read: [ref("d1", 0)] }), sent, 1);
    expect(applied.entries).toBe(1);
    expect(applied.project.aiWorkflow?.inventory).toHaveLength(MAX_INVENTORY_ENTRIES);
    expect(applied.closed).toBe(false);
    // what the browser saw of the page the server did not read is still there
    expect(viewedCells(applied.project, "d2", 0, size)).toEqual(
      cellsIn(size, [{ x: 0, y: 0, w: 500, h: 800 }]),
    );
  });

  it("says nothing in the kickoff when the server read nothing", () => {
    expect(serverReadingKickoff(takeoff())).toBe("");
    const gaveUp = giveUpServerReading(takeoff(), 9);
    expect(gaveUp.aiWorkflow).toEqual({
      inventory: [],
      serverReading: { at: 9, read: 0, unread: [] },
    });
    expect(serverReadingKickoff(gaveUp)).toBe("");
  });
});
