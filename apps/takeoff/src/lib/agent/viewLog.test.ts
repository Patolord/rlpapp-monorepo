import { describe, expect, it } from "vitest";
import { applyRevision } from "../align";
import type { Project } from "../types";
import { fakeApp } from "./testContext";
import { commitWithViews, ViewLog } from "./viewLog";
import { endPass, startPass } from "./workflow";

const PAGE = { w: 1000, h: 800 };
const LEFT = { x: 0, y: 0, w: 450, h: 800 };
const RIGHT = { x: 450, y: 0, w: 550, h: 800 };

/** The takeoff as a reloaded page gets it: written to the file and read back. */
const saved = (project: Project): Project => JSON.parse(JSON.stringify(project));

describe("what was seen in this session", () => {
  it("counts only pictures sharp enough to read", () => {
    const log = new ViewLog();
    log.record("d1", 0, { x: 0, y: 0, w: 1000, h: 800 }, 1);
    expect(log.coverage("d1", 0, PAGE).seen).toBe(0);
    log.record("d1", 0, LEFT, 2);
    const half = log.coverage("d1", 0, PAGE);
    expect(half.seen).toBeCloseTo(18 / 42);
    // one region per row: the cells to the right of the picture, merged
    expect(half.unseen).toHaveLength(6);
    expect(half.unseen[0]).toEqual({ x: 450, y: 0, w: 550, h: 150 });
    log.record("d1", 0, RIGHT, 2);
    expect(log.coverage("d1", 0, PAGE)).toEqual({ seen: 1, unseen: [] });
    expect(log.coverage("d1", 1, PAGE).seen).toBe(0);
  });
});

describe("what the takeoff remembers", () => {
  it("keeps the pictures in memory while no pass is under way", () => {
    const app = fakeApp();
    app.ctx.seen.record("d1", 0, LEFT, 2, PAGE);
    const idle = app.project();
    expect(app.ctx.seen.saveTo(idle)).toBe(idle);
    commitWithViews(app.ctx, (p) => p);
    expect(app.commits).toBe(0);
    // and they join the pass that starts
    commitWithViews(app.ctx, startPass);
    expect(app.commits).toBe(1);
    expect(app.project().aiWorkflow?.viewed?.d1.pages[0]).toMatchObject({ cols: 7, rows: 6 });
  });

  it("writes the pictures with the edit of a pass tool, as one undo step, and only once", () => {
    const app = fakeApp();
    app.ctx.commit(startPass);
    app.ctx.seen.record("d1", 0, LEFT, 2, PAGE);
    commitWithViews(app.ctx, (p) => p);
    expect(app.commits).toBe(2);
    const first = app.project();
    // nothing new seen: nothing to commit
    commitWithViews(app.ctx, (p) => p);
    expect(app.project()).toBe(first);
    // the same area again changes nothing either
    app.ctx.seen.record("d1", 0, { x: 0, y: 0, w: 300, h: 300 }, 3, PAGE);
    commitWithViews(app.ctx, (p) => p);
    expect(app.project()).toBe(first);
    app.ctx.seen.record("d1", 0, RIGHT, 2, PAGE);
    commitWithViews(app.ctx, (p) => p);
    expect(app.commits).toBe(3);
    expect(app.ctx.seen.coverage("d1", 0, PAGE).seen).toBe(1);
  });

  it("is restored when the takeoff is opened again", () => {
    const first = fakeApp();
    first.ctx.commit(startPass);
    first.ctx.seen.record("d1", 0, LEFT, 2, PAGE);
    first.ctx.seen.record("d1", 0, RIGHT, 2, PAGE);
    commitWithViews(first.ctx, (p) => p);

    // another session: a new log, with nothing in memory
    const reloaded = fakeApp({ project: saved(first.project()) });
    expect(reloaded.ctx.seen.coverage("d1", 0, PAGE)).toEqual({ seen: 1, unseen: [] });
    expect(reloaded.ctx.seen.coverage("d1", 1, PAGE).seen).toBe(0);
  });

  it("saves a picture recorded without the page's size once the size is known", () => {
    const app = fakeApp();
    app.ctx.commit(startPass);
    app.ctx.seen.record("d1", 0, { x: 0, y: 0, w: 1000, h: 800 }, 2);
    commitWithViews(app.ctx, (p) => p);
    expect(app.project().aiWorkflow?.viewed).toBeUndefined();
    expect(app.ctx.seen.coverage("d1", 0, PAGE).seen).toBe(1);
    commitWithViews(app.ctx, (p) => p);
    expect(fakeApp({ project: saved(app.project()) }).ctx.seen.coverage("d1", 0, PAGE).seen).toBe(
      1,
    );
  });

  it("is the open takeoff's: another one opened in its place starts with its own", () => {
    const app = fakeApp();
    app.ctx.commit(startPass);
    app.ctx.seen.record("d1", 0, LEFT, 2, PAGE);
    commitWithViews(app.ctx, (p) => p);
    const half = app.project();
    // seen, not saved yet
    app.ctx.seen.record("d1", 0, RIGHT, 2, PAGE);
    expect(app.ctx.seen.coverage("d1", 0, PAGE).seen).toBe(1);

    // the same file opened again, as it was saved: the unsaved picture is not this takeoff's
    app.open(saved(half));
    expect(app.ctx.seen.coverage("d1", 0, PAGE).seen).toBeCloseTo(18 / 42);
    // a takeoff with the same drawing id and nothing read
    app.open({ ...saved(half), aiWorkflow: { inventory: [] } });
    expect(app.ctx.seen.coverage("d1", 0, PAGE).seen).toBe(0);
    // and back: what it holds is what counts
    app.open(saved(half));
    expect(app.ctx.seen.coverage("d1", 0, PAGE).seen).toBeCloseTo(18 / 42);
  });

  it("follows the takeoff back when an edit is undone", () => {
    const app = fakeApp();
    app.ctx.commit(startPass);
    const before = app.project();
    app.ctx.seen.record("d1", 0, LEFT, 2, PAGE);
    commitWithViews(app.ctx, (p) => p);
    // undo, as the store does it: the takeoff of before, in the same session
    app.ctx.commit(() => before);
    expect(app.ctx.seen.coverage("d1", 0, PAGE).seen).toBe(0);
  });

  it("leaves with the pass", () => {
    const app = fakeApp();
    app.ctx.commit(startPass);
    app.ctx.seen.record("d1", 0, LEFT, 2, PAGE);
    app.ctx.seen.record("d1", 0, RIGHT, 2, PAGE);
    commitWithViews(app.ctx, (p) => p);
    app.ctx.commit(endPass);
    expect(app.project().aiWorkflow).toBeUndefined();
    expect(app.ctx.seen.coverage("d1", 0, PAGE).seen).toBe(0);
    // a new pass reads the sheets again: its inventory is empty
    app.ctx.commit(startPass);
    expect(app.ctx.seen.coverage("d1", 0, PAGE).seen).toBe(0);
  });
});

describe("a drawing that changed since it was read", () => {
  const read = () => {
    const app = fakeApp();
    app.ctx.commit(startPass);
    app.ctx.seen.record("d1", 0, LEFT, 2, PAGE);
    commitWithViews(app.ctx, (p) => p);
    // seen and not saved yet
    app.ctx.seen.record("d1", 0, RIGHT, 2, PAGE);
    expect(app.ctx.seen.coverage("d1", 0, PAGE).seen).toBe(1);
    return app;
  };

  it("was not read once its PDF is replaced by a revision, saved or not", () => {
    const app = read();
    app.ctx.commit((p) =>
      applyRevision(p, "d1", {
        path: "C:/obra/planta-revB.pdf",
        name: "planta-revB.pdf",
        pageMap: [0],
        transforms: [null],
        pageCount: 1,
        now: 5,
      }),
    );
    expect(app.ctx.seen.coverage("d1", 0, PAGE).seen).toBe(0);
    // what is read on the new PDF replaces what the takeoff held of the old one
    app.ctx.seen.record("d1", 0, RIGHT, 2, PAGE);
    commitWithViews(app.ctx, (p) => p);
    expect(app.project().aiWorkflow?.viewed?.d1.pdf).toBe("C:/obra/planta-revB.pdf@5");
    expect(app.ctx.seen.coverage("d1", 0, PAGE).seen).toBeCloseTo(24 / 42);
  });

  it("was not read on a page of another size", () => {
    const app = read();
    commitWithViews(app.ctx, (p) => p);
    const reloaded = fakeApp({ project: saved(app.project()) });
    expect(reloaded.ctx.seen.coverage("d1", 0, PAGE).seen).toBe(1);
    expect(reloaded.ctx.seen.coverage("d1", 0, { w: 1200, h: 800 }).seen).toBe(0);
    expect(reloaded.ctx.seen.coverage("d1", 0, { w: 800, h: 1000 }).seen).toBe(0);
  });

  it("is forgotten with the drawing", () => {
    const app = read();
    commitWithViews(app.ctx, (p) => p);
    const drawings = app.project().drawings;
    app.ctx.commit((p) => ({ ...p, drawings: [], activeDrawingId: null }));
    expect(app.ctx.seen.coverage("d1", 0, PAGE).seen).toBe(0);
    // a picture of a drawing the takeoff does not have is not saved
    app.ctx.seen.record("d1", 0, LEFT, 2, PAGE);
    const without = app.project();
    expect(app.ctx.seen.saveTo(without)).toBe(without);
    // the removal undone: the takeoff of before comes back, with what was read on the drawing
    app.ctx.commit((p) => ({ ...p, drawings, activeDrawingId: "d1" }));
    expect(app.ctx.seen.coverage("d1", 0, PAGE).seen).toBe(1);
  });
});
