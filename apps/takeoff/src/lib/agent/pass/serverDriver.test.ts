import {
  decideTakeoffPassStep,
  type TakeoffPassAttempts,
  type TakeoffPassPhaseReport,
  type TakeoffPassPlanSnapshot,
  type TakeoffPassState,
  type TakeoffPassTally,
  type TakeoffPassUnit,
  type TakeoffPassUnitRuns,
  takeoffPassPhase,
  tallyTakeoffPassDecision,
} from "@rlpapp/shared/takeoff/agentPass";
import { mergeServerReading } from "@rlpapp/shared/takeoff/agentServerReading";
import { afterEach, describe, expect, it, vi } from "vitest";
import { planSnapshot } from "../planOverview";
import { type FakeApp, type FakeDoc, fakeApp } from "../testContext";
import { AGENT_TOOLS } from "../tools";
import { approvePlan, passStep, requestPlanRevision, startPass } from "../workflow";
import type { ReadingApi, RegisteredPage } from "./pageUpload";
import { type PhaseRun, type PhaseTurn, runPass } from "./runner";
import {
  openServerPass,
  PassAbortedError,
  type PassApi,
  PassServerError,
  type ServerPass,
} from "./serverDriver";
import {
  type ReadingProgress,
  readOnServer,
  type ServerReadingOutcome,
  wantsServerReading,
} from "./serverReading";
import { SAFETY_READ_MS } from "./watch";

const reading: TakeoffPassState = {
  kind: "phase",
  phase: "reading",
  missing: ["The inventory is empty"],
};
const planning: TakeoffPassState = { kind: "phase", phase: "planning", missing: ["no plan"] };
const marking: TakeoffPassState = { kind: "phase", phase: "marking", missing: ["2 missing"] };

const exaust: TakeoffPassUnit = { id: "d:exaustao", label: "Exaustão" };
const infra: TakeoffPassUnit = { id: "d:infra ac", label: "Infra AC" };
/** The marking as an editor that runs it by units reports it: `unit` is the next one. */
const markingOf = (
  unit: TakeoffPassUnit,
  covered: [number, number] = [0, 0],
): TakeoffPassState => ({
  kind: "phase",
  phase: "marking",
  missing: [`${unit.label}: 1 missing`],
  marking: {
    unit,
    remaining: covered.filter((n) => n < 2).length,
    units: [
      { ...exaust, entries: 2, covered: covered[0] },
      { ...infra, entries: 2, covered: covered[1] },
    ],
  },
});

const existing = (over: Partial<ServerPass>): ServerPass => ({
  id: "pass9",
  status: "running",
  instruction: null,
  expects: "takeoffState",
  errorMessage: null,
  ...over,
});

/**
 * The backend's pass as the editor sees it, with the workflow's rule (the same shared function)
 * and its guards: each event is taken once, and only when it is the one the pass expects.
 * `lag` reads of the pass go by before a decision shows, as the workflow takes a moment to run.
 */
function fakeServer(
  opts: {
    lag?: number;
    existing?: ServerPass;
    /** Runs of each phase the existing pass already made. */
    attempts?: TakeoffPassAttempts;
    /** Runs of each unit of the marking the existing pass already made. */
    unitRuns?: TakeoffPassUnitRuns[];
    /**
     * The company turned the reading on the server on: a pass that asks for it starts by
     * waiting for the editor's pages. `unreadable` are the pages (by index) the model fails
     * on, `refusal` a reading refused before any page is read (the kill switch, a budget).
     */
    serverReading?: { unreadable?: number[]; refusal?: string };
  } = {},
) {
  const calls: string[] = [];
  const reports: { seq: number; report: TakeoffPassPhaseReport }[] = [];
  const attempts: TakeoffPassAttempts = { ...opts.attempts };
  let unitRuns: TakeoffPassUnitRuns[] = [...(opts.unitRuns ?? [])];
  /** What the pass keeps of the user's answers to its plan. */
  const plan: { approved: (TakeoffPassPlanSnapshot | null)[]; revisions: string[] } = {
    approved: [],
    revisions: [],
  };
  let runs = Object.values(attempts).reduce((sum, n) => sum + (n ?? 0), 0);
  let pass: ServerPass | null = opts.existing ?? null;
  let pending: ServerPass["instruction"] = null;
  let lagLeft = 0;
  const started: Record<string, unknown>[] = [];
  const active = () => pass?.status === "running" || pass?.status === "awaiting_approval";
  /** The pages the editor registered for the reading on the server, and the pictures stored. */
  const sent: RegisteredPage[] = [];
  const stored = new Set<string>();
  const unreadable = (page: RegisteredPage) =>
    Boolean(opts.serverReading?.refusal) ||
    (opts.serverReading?.unreadable ?? []).includes(page.index);
  const readingState = (
    status: NonNullable<ServerPass["reading"]>["status"],
    message: string | null = null,
  ) => {
    const failed = sent.filter((p) => unreadable(p)).length;
    return { status, pages: sent.length, done: sent.length - failed, failed, message };
  };
  const api: PassApi = {
    async start(args) {
      calls.push("start");
      started.push(args);
      pass = existing({ id: `pass${started.length}` });
      // granted only with the setting on, whatever the editor asks
      if (args.serverReading && opts.serverReading) {
        pass = { ...pass, expects: "readingPages", reading: readingState("uploading") };
      }
      return { passId: pass.id };
    },
    async active() {
      calls.push("active");
      return pass && active() ? pass : null;
    },
    async get() {
      if (!pass) throw new Error("no pass");
      if (pending && lagLeft-- <= 0) {
        const kind = pending.kind;
        pass = {
          ...pass,
          instruction: pending,
          status: kind === "approval" ? "awaiting_approval" : kind === "run" ? "running" : kind,
          expects: kind === "run" ? "phaseReport" : kind === "approval" ? "planApproval" : null,
        };
        pending = null;
      }
      return pass;
    },
    async reportState(_id, state) {
      if (pass?.expects !== "takeoffState") throw new Error("state not expected");
      calls.push(`state:${state.kind === "phase" ? state.phase : state.kind}`);
      const decision = decideTakeoffPassStep(state, attempts, runs, unitRuns);
      // counted as the backend counts: per phase and, in the marking, per unit
      const tally: TakeoffPassTally = tallyTakeoffPassDecision(
        { attempts, runs, unitRuns },
        decision,
      );
      Object.assign(attempts, tally.attempts);
      runs = tally.runs;
      unitRuns = tally.unitRuns;
      // the units as the editor last reported them, each with the runs the pass counted
      const reported = state.kind === "phase" ? state.marking?.units : undefined;
      pass = {
        ...pass,
        expects: null,
        ...(reported
          ? {
              markingUnits: reported.map((u) => ({
                ...u,
                attempts: unitRuns.find((r) => r.id === u.id)?.attempts ?? 0,
              })),
            }
          : {}),
      };
      pending = { seq: (pass.instruction?.seq ?? 0) + 1, ...decision };
      lagLeft = opts.lag ?? 0;
    },
    async reportPhase(_id, seq, report) {
      if (pass?.expects !== "phaseReport" || pass.instruction?.seq !== seq) return;
      calls.push(`phase:${report.status}`);
      reports.push({ seq, report });
      pass =
        report.status === "completed"
          ? { ...pass, expects: "takeoffState" }
          : { ...pass, status: "stopped", expects: null };
    },
    async approvePlan(_id, snapshot) {
      if (pass?.expects !== "planApproval") throw new Error("no plan awaits approval");
      calls.push("approve");
      plan.approved.push(snapshot ?? null);
      pass = { ...pass, status: "running", expects: "takeoffState" };
    },
    async requestPlanRevision(_id, feedback) {
      // the same guard as the approval, and no approval recorded
      if (pass?.expects !== "planApproval") throw new Error("no plan awaits approval");
      if (!feedback.trim()) throw new Error("nothing asked");
      calls.push("revise");
      plan.revisions.push(feedback);
      // the run the user asked for does not count against the phase's own attempts
      attempts.planning = 0;
      pass = { ...pass, status: "running", expects: "takeoffState" };
    },
    async cancel() {
      calls.push("cancel");
      if (pass) pass = { ...pass, status: "canceled", expects: null };
      // the pictures of a pass leave with it, however it ends
      stored.clear();
    },
  };

  const uploading = () => {
    if (pass?.expects !== "readingPages") throw new Error("pages not expected");
  };
  const reading: ReadingApi = {
    get: (id) => api.get(id),
    async uploadUrls(_id, count) {
      uploading();
      return Array.from({ length: count }, (_, i) => `url:${stored.size + i}`);
    },
    async upload(url) {
      const id = `file:${url}`;
      stored.add(id);
      return id;
    },
    async registerPage(page) {
      uploading();
      if (!page.tiles.every((t) => stored.has(t.storageId) && /^[0-9a-f]{64}$/.test(t.sha256))) {
        throw new Error("not the pictures just uploaded");
      }
      sent.push(page);
      return { ok: true };
    },
    async reportPages() {
      uploading();
      calls.push("pages");
      // the workflow reads the pages, closes the reading and deletes the pictures
      const refusal = opts.serverReading?.refusal ?? null;
      const read = sent.some((p) => !unreadable(p));
      pass = pass && {
        ...pass,
        expects: "takeoffState",
        reading: readingState(read ? "ready" : "failed", refusal),
      };
      stored.clear();
    },
    async skip(_id, reason) {
      uploading();
      calls.push("skip");
      pass = pass && { ...pass, expects: "takeoffState", reading: readingState("skipped", reason) };
      stored.clear();
    },
    // the backend's own merge, over one schedule row per page read
    async result() {
      return mergeServerReading(
        sent.map((p) => ({
          index: p.index,
          drawingKey: p.drawingKey,
          drawingName: p.drawingName,
          page: p.page,
          ...(unreadable(p)
            ? { status: "failed" as const, error: "O modelo respondeu com erro (HTTP 500)." }
            : {
                status: "done" as const,
                extraction: {
                  titleBlock: { scale: "1:50" },
                  legend: [],
                  scheduleRows: [
                    {
                      source: "grelha (x1)",
                      quantity: 1,
                      region: { x: 10, y: 20, w: 200, h: 40 },
                    },
                  ],
                  callouts: [],
                },
              }),
        })),
      );
    },
  };
  return { api, reading, sent, stored, calls, reports, started, plan, pass: () => pass };
}

const noSleep = async () => {};
const base = { sleep: noSleep, planApproved: false };

/**
 * The same backend seen by a host that follows the pass: `watch` hands over the pass the
 * client already has and each change of it, as the dashboard's subscription does. `publish`
 * is the workflow's decision reaching the subscribers; with `decides` it comes by itself
 * after each state the editor sends. Reads of the pass over HTTP are counted.
 */
function watchedServer(opts: { existing?: ServerPass; decides?: boolean } = {}) {
  const server = fakeServer({ existing: opts.existing });
  const listeners = new Set<(pass: ServerPass) => void>();
  const counts = { subscribed: 0, unsubscribed: 0, reads: 0 };
  const read = server.api.get;
  server.api.get = async (id) => {
    counts.reads++;
    return read(id);
  };
  const publish = async (over: Partial<ServerPass> = {}) => {
    const pass = { ...(await read("")), ...over };
    for (const listener of [...listeners]) listener(pass);
  };
  server.api.watch = (_passId, onChange) => {
    counts.subscribed++;
    listeners.add(onChange);
    const known = server.pass();
    if (known) onChange(known);
    return () => {
      counts.unsubscribed++;
      listeners.delete(onChange);
    };
  };
  if (opts.decides) {
    const reportState = server.api.reportState;
    server.api.reportState = async (id, state) => {
      await reportState(id, state);
      setTimeout(() => void publish(), 0);
    };
  }
  return { ...server, listeners, counts, publish };
}

/** Lets what is already queued run: the driver gets from its report to its wait. */
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("the pass driven by the backend", () => {
  it("starts a pass, sends where the takeoff stands and runs what the workflow decides", async () => {
    const server = fakeServer({ lag: 2 });
    const driver = await openServerPass(server.api, {
      ...base,
      takeoffExternalId: "proj-a",
      takeoffName: "Obra A",
      workspaceId: "ws1",
      state: reading,
    });
    expect(server.started).toEqual([
      { takeoffExternalId: "proj-a", takeoffName: "Obra A", workspaceId: "ws1" },
    ]);
    expect(driver.passId).toBe("pass1");

    // the decision is not there on the first read: the driver waits for a new seq
    expect(await driver.decide(reading)).toEqual({ kind: "run", phase: "reading", attempt: 1 });
    const turn: PhaseTurn = { status: "completed", tools: ["update_inventory"] };
    await driver.report(turn);
    expect(server.reports).toEqual([{ seq: 1, report: turn }]);

    expect(await driver.decide({ kind: "approval" })).toEqual({ kind: "approval" });
    // the workflow waits for the approval now: asked again, the driver does not report again
    expect(await driver.decide({ kind: "approval" })).toEqual({ kind: "approval" });
    expect(server.calls).toEqual([
      "active",
      "start",
      "state:reading",
      "phase:completed",
      "state:approval",
    ]);
  });

  it("goes on with a pass that expects the takeoff's state", async () => {
    // the page was reloaded after a phase reported and before the next state was sent
    const server = fakeServer({
      existing: existing({ instruction: { seq: 3, kind: "run", phase: "reading", attempt: 1 } }),
    });
    const driver = await openServerPass(server.api, {
      ...base,
      takeoffExternalId: "proj-a",
      state: planning,
    });
    expect(driver.passId).toBe("pass9");
    expect(await driver.decide(planning)).toEqual({ kind: "run", phase: "planning", attempt: 1 });
    expect(server.calls).toEqual(["active", "state:planning"]);
  });

  describe("a pass that waits for the plan's approval", () => {
    const waiting = () =>
      existing({
        status: "awaiting_approval",
        instruction: { seq: 4, kind: "approval" },
        expects: "planApproval",
      });

    it("is kept while the plan still waits on the takeoff", async () => {
      const server = fakeServer({ existing: waiting() });
      const driver = await openServerPass(server.api, {
        ...base,
        takeoffExternalId: "proj-a",
        state: { kind: "approval" },
      });
      expect(driver.passId).toBe("pass9");
      expect(await driver.decide({ kind: "approval" })).toEqual({ kind: "approval" });
      expect(server.calls).toEqual(["active"]);
    });

    it("is approved once the takeoff shows the user approved the plan", async () => {
      const server = fakeServer({ existing: waiting() });
      const driver = await openServerPass(server.api, {
        ...base,
        takeoffExternalId: "proj-a",
        state: marking,
        planApproved: true,
      });
      expect(driver.passId).toBe("pass9");
      expect(await driver.decide(marking)).toEqual({ kind: "run", phase: "marking", attempt: 1 });
      expect(server.calls).toEqual(["active", "approve", "state:marking"]);
      await driver.report({ status: "completed", tools: [] });
      expect(server.reports[0].seq).toBe(5);
    });

    it("is approved with what the plan held, for the pass to keep", async () => {
      const server = fakeServer({ existing: waiting() });
      const approvedPlan = {
        summary: "Escala 1:50.",
        locations: 3,
        disciplines: 2,
        inventory: 9,
        notes: 1,
      };
      await openServerPass(server.api, {
        ...base,
        takeoffExternalId: "proj-a",
        state: marking,
        planApproved: true,
        approvedPlan,
      });
      expect(server.plan.approved).toEqual([approvedPlan]);
      expect(server.plan.revisions).toEqual([]);
    });

    it("goes back to planning in the same pass when the user sent the plan back", async () => {
      // the planning phase had used every run it gets before the plan was put up
      const max = takeoffPassPhase("planning").maxAttempts;
      const server = fakeServer({ existing: waiting(), attempts: { planning: max } });
      const driver = await openServerPass(server.api, {
        ...base,
        takeoffExternalId: "proj-a",
        state: planning,
        planRevision: "  A escala da prancha 2 é 1:75.  ",
      });
      // no cancel and restart, and nothing approved
      expect(server.calls).toEqual(["active", "revise"]);
      expect(driver.passId).toBe("pass9");
      expect(server.plan).toEqual({ approved: [], revisions: ["A escala da prancha 2 é 1:75."] });
      expect(server.started).toHaveLength(0);
      // the run the user asked for is a first attempt, not one past the phase's limit
      expect(await driver.decide(planning)).toEqual({ kind: "run", phase: "planning", attempt: 1 });
      expect(server.calls).toEqual(["active", "revise", "state:planning"]);
      await driver.report({ status: "completed", tools: ["request_plan_approval"] });
      expect(server.reports[0].seq).toBe(5);
      expect(await driver.decide({ kind: "approval" })).toEqual({ kind: "approval" });
    });

    it("still waits while the plan waits on the takeoff, whatever feedback it kept", async () => {
      const server = fakeServer({ existing: waiting() });
      await openServerPass(server.api, {
        ...base,
        takeoffExternalId: "proj-a",
        state: { kind: "approval" },
        planRevision: "Falta o térreo",
      });
      expect(server.calls).toEqual(["active"]);
    });

    it("is ended, with no approval recorded, when the plan was reopened instead", async () => {
      // the user answered with corrections in the chat: the inventory changed, the plan is
      // open again, and nobody approved the one that was waiting
      const server = fakeServer({ existing: waiting() });
      const driver = await openServerPass(server.api, {
        ...base,
        takeoffExternalId: "proj-a",
        state: planning,
      });
      expect(server.calls).toEqual(["active", "cancel", "start"]);
      expect(server.calls).not.toContain("approve");
      expect(driver.passId).toBe("pass1");
      expect(await driver.decide(planning)).toEqual({ kind: "run", phase: "planning", attempt: 1 });
    });
  });

  it("closes a run the page reload interrupted and starts a new pass", async () => {
    const server = fakeServer({
      existing: existing({
        id: "pass3",
        instruction: { seq: 2, kind: "run", phase: "reading", attempt: 2 },
        expects: "phaseReport",
      }),
    });
    const driver = await openServerPass(server.api, {
      ...base,
      takeoffExternalId: "proj-a",
      state: reading,
    });
    // that run's report will never come, so it is reported as interrupted, which ends the pass
    expect(server.reports).toEqual([{ seq: 2, report: { status: "aborted", tools: [] } }]);
    expect(server.calls).toEqual(["active", "phase:aborted", "start"]);
    expect(driver.passId).toBe("pass1");
  });

  it("ends a pass caught while the workflow was deciding, and starts another", async () => {
    const server = fakeServer({ existing: existing({ expects: null }) });
    const driver = await openServerPass(server.api, {
      ...base,
      takeoffExternalId: "proj-a",
      state: reading,
    });
    expect(server.calls).toEqual(["active", "cancel", "start"]);
    expect(driver.passId).toBe("pass1");
  });

  it("passes on stuck and done", async () => {
    const server = fakeServer();
    const driver = await openServerPass(server.api, { ...base, state: reading });
    // no takeoff id to look a pass up by: a new one, with no lookup
    expect(server.calls).toEqual(["start"]);
    for (let attempt = 1; attempt <= 4; attempt++) {
      expect(await driver.decide(reading)).toMatchObject({ kind: "run", attempt });
      await driver.report({ status: "completed", unfinished: true, tools: [] });
    }
    expect(await driver.decide(reading)).toEqual({
      kind: "stuck",
      phase: "reading",
      missing: ["The inventory is empty"],
    });

    const other = fakeServer();
    const second = await openServerPass(other.api, { ...base, state: { kind: "done" } });
    expect(await second.decide({ kind: "done" })).toEqual({ kind: "done" });
  });

  describe("the marking run one unit at a time", () => {
    const done = { status: "completed", tools: [] } as const;

    it("runs the unit the workflow decided on, each unit counted by itself", async () => {
      const server = fakeServer({ existing: existing({}), attempts: { reading: 1, planning: 1 } });
      const driver = await openServerPass(server.api, {
        ...base,
        takeoffExternalId: "proj-a",
        state: markingOf(exaust),
      });
      expect(await driver.decide(markingOf(exaust))).toEqual({
        kind: "run",
        phase: "marking",
        attempt: 1,
        unit: exaust,
      });
      await driver.report(done);
      // the first unit is done: the next one starts from its own first run
      expect(await driver.decide(markingOf(infra, [2, 0]))).toEqual({
        kind: "run",
        phase: "marking",
        attempt: 1,
        unit: infra,
      });
      await driver.report(done);
      // not done yet: the same unit again, and only it
      expect(await driver.decide(markingOf(infra, [2, 1]))).toEqual({
        kind: "run",
        phase: "marking",
        attempt: 2,
        unit: infra,
      });
      // what a second tab reads of the marking under way
      expect(server.pass()?.markingUnits).toEqual([
        { ...exaust, entries: 2, covered: 2, attempts: 1 },
        { ...infra, entries: 2, covered: 1, attempts: 2 },
      ]);
    });

    it("passes on the unit that used its runs when the workflow stops as stuck", async () => {
      const max = takeoffPassPhase("marking").maxAttempts;
      const server = fakeServer({
        existing: existing({}),
        attempts: { reading: 1, planning: 1, marking: max + 1 },
        unitRuns: [
          { ...exaust, attempts: 1 },
          { ...infra, attempts: max },
        ],
      });
      const driver = await openServerPass(server.api, {
        ...base,
        takeoffExternalId: "proj-a",
        state: markingOf(infra, [2, 1]),
      });
      expect(await driver.decide(markingOf(infra, [2, 1]))).toEqual({
        kind: "stuck",
        phase: "marking",
        missing: ["Infra AC: 1 missing"],
        unit: infra,
      });
    });

    it("goes on with the same pass after a reload between two units, the runs of each kept", async () => {
      // the page was reloaded after a unit's run reported and before the next state was sent
      const server = fakeServer({
        existing: existing({
          instruction: { seq: 5, kind: "run", phase: "marking", attempt: 2, unit: infra },
        }),
        attempts: { reading: 1, planning: 1, marking: 3 },
        unitRuns: [
          { ...exaust, attempts: 1 },
          { ...infra, attempts: 2 },
        ],
      });
      const driver = await openServerPass(server.api, {
        ...base,
        takeoffExternalId: "proj-a",
        state: markingOf(infra, [2, 1]),
        planApproved: true,
      });
      expect(driver.passId).toBe("pass9");
      expect(server.calls).toEqual(["active"]);
      expect(await driver.decide(markingOf(infra, [2, 1]))).toEqual({
        kind: "run",
        phase: "marking",
        attempt: 3,
        unit: infra,
      });
    });

    it("closes a unit's run the reload interrupted, and starts a new pass for what is left", async () => {
      const server = fakeServer({
        existing: existing({
          id: "pass3",
          instruction: { seq: 6, kind: "run", phase: "marking", attempt: 3, unit: infra },
          expects: "phaseReport",
        }),
      });
      const driver = await openServerPass(server.api, {
        ...base,
        takeoffExternalId: "proj-a",
        state: markingOf(infra, [2, 1]),
        planApproved: true,
      });
      expect(server.reports).toEqual([{ seq: 6, report: { status: "aborted", tools: [] } }]);
      expect(server.calls).toEqual(["active", "phase:aborted", "start"]);
      expect(driver.passId).toBe("pass1");
    });
  });

  it("gives up with a message for the user when the backend does not answer or fails", async () => {
    const silent = fakeServer({ lag: 1_000_000 });
    const driver = await openServerPass(silent.api, { ...base, state: reading, timeoutMs: 2000 });
    const failure = driver.decide(reading);
    await expect(failure).rejects.toThrow(PassServerError);
    await expect(failure).rejects.toThrow("não respondeu");

    const failing = fakeServer({ lag: 1_000_000 });
    const broken = await openServerPass(failing.api, { ...base, state: reading });
    const real = failing.api.get;
    failing.api.get = async (id) => ({
      ...(await real(id)),
      status: "error",
      errorMessage: "boom",
    });
    await expect(broken.decide(reading)).rejects.toThrow("falhou no servidor: boom");
  });

  it("stops waiting as soon as the pass ended with no new instruction", async () => {
    // the workflow ran out of loops, or was closed from outside: the status says so, no seq does
    const server = fakeServer({ lag: 1_000_000 });
    const driver = await openServerPass(server.api, { ...base, state: reading });
    const real = server.api.get;
    let reads = 0;
    server.api.get = async (id) => {
      reads++;
      return { ...(await real(id)), status: "stopped" };
    };
    await expect(driver.decide(reading)).rejects.toThrow("encerrada no servidor");
    expect(reads).toBe(1);
  });

  it("ends the wait at once when the user stops the pass", async () => {
    const server = fakeServer({ lag: 1_000_000 });
    const abort = new AbortController();
    const driver = await openServerPass(server.api, {
      ...base,
      state: reading,
      signal: abort.signal,
      // a wait that never ends by itself: only Stop gets the driver out of it
      sleep: () => new Promise<void>(() => {}),
    });
    const waiting = driver.decide(reading);
    abort.abort();
    await expect(waiting).rejects.toThrow(PassAbortedError);
    await expect(driver.decide(reading)).rejects.toThrow(PassAbortedError);
  });
});

describe("the pass followed through the host's subscription", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A driver that sent the takeoff's state and now waits for what the workflow decides. */
  async function waiting(opts: { timeoutMs?: number; signal?: AbortSignal } = {}) {
    const server = watchedServer();
    const driver = await openServerPass(server.api, { ...base, state: reading, ...opts });
    const decision = driver.decide(reading);
    // a rejection is looked at by each test, later
    decision.catch(() => undefined);
    await tick();
    expect(server.listeners.size).toBe(1);
    return { server, driver, decision };
  }

  it("takes the instruction the moment the subscription delivers it, with no read", async () => {
    const { server, driver, decision } = await waiting();
    await server.publish();
    expect(await decision).toEqual({ kind: "run", phase: "reading", attempt: 1 });
    expect(server.counts).toEqual({ subscribed: 1, unsubscribed: 1, reads: 0 });
    expect(server.listeners.size).toBe(0);

    // the next wait is a subscription of its own, and the report goes under the new seq
    await driver.report({ status: "completed", tools: [] });
    expect(server.reports[0].seq).toBe(1);
    const next = driver.decide({ kind: "approval" });
    await tick();
    await server.publish();
    expect(await next).toEqual({ kind: "approval" });
    expect(server.counts).toEqual({ subscribed: 2, unsubscribed: 2, reads: 0 });
  });

  it("keeps waiting while the pass delivered shows no newer instruction", async () => {
    const server = watchedServer({
      existing: existing({ instruction: { seq: 3, kind: "run", phase: "reading", attempt: 1 } }),
    });
    const driver = await openServerPass(server.api, {
      ...base,
      takeoffExternalId: "proj-a",
      state: planning,
    });
    let settled = false;
    const decision = driver.decide(planning).finally(() => {
      settled = true;
    });
    await tick();
    // what the client had when the wait began is the instruction already carried out
    expect(settled).toBe(false);
    expect(server.counts.unsubscribed).toBe(0);
    await server.publish();
    expect(await decision).toEqual({ kind: "run", phase: "planning", attempt: 1 });
    expect(server.counts).toEqual({ subscribed: 1, unsubscribed: 1, reads: 0 });
  });

  it("takes an instruction the client already has when the wait begins", async () => {
    // the workflow decided before the editor subscribed: nothing more will be delivered
    const server = watchedServer();
    const driver = await openServerPass(server.api, { ...base, state: reading });
    const reportState = server.api.reportState;
    server.api.reportState = async (id, state) => {
      await reportState(id, state);
      await server.publish();
    };
    expect(await driver.decide(reading)).toEqual({ kind: "run", phase: "reading", attempt: 1 });
    expect(server.counts).toEqual({ subscribed: 1, unsubscribed: 1, reads: 0 });
  });

  it.each([
    [{ status: "error", errorMessage: "boom" }, "falhou no servidor: boom"],
    [{ status: "canceled" }, "encerrada em outro lugar"],
    [{ status: "stopped" }, "encerrada no servidor"],
  ] as const)("ends the wait at once when the pass ended: %o", async (over, message) => {
    const { server, decision } = await waiting();
    for (const listener of [...server.listeners]) {
      listener({ ...existing({ id: "pass1", expects: null }), ...over });
    }
    await expect(decision).rejects.toThrow(PassServerError);
    await expect(decision).rejects.toThrow(message);
    expect(server.counts).toEqual({ subscribed: 1, unsubscribed: 1, reads: 0 });
  });

  it("ends the wait at once, and the subscription, when the user stops the pass", async () => {
    const abort = new AbortController();
    const { server, driver, decision } = await waiting({ signal: abort.signal });
    abort.abort();
    await expect(decision).rejects.toThrow(PassAbortedError);
    expect(server.counts).toEqual({ subscribed: 1, unsubscribed: 1, reads: 0 });
    // stopped before a wait: nothing is sent and nothing is subscribed to
    await expect(driver.decide(reading)).rejects.toThrow(PassAbortedError);
    expect(server.counts.subscribed).toBe(1);
  });

  it("gives up with the same message when nothing comes in time", async () => {
    vi.useFakeTimers();
    const server = watchedServer();
    const driver = await openServerPass(server.api, { ...base, state: reading, timeoutMs: 2000 });
    const decision = driver.decide(reading);
    const failure = expect(decision).rejects.toThrow(
      "O servidor não respondeu à passada. Verifique a conexão e clique em Continuar passada.",
    );
    await vi.advanceTimersByTimeAsync(1999);
    expect(server.counts.unsubscribed).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await failure;
    await expect(decision).rejects.toThrow(PassServerError);
    expect(server.counts).toEqual({ subscribed: 1, unsubscribed: 1, reads: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reads the pass over HTTP when the subscription stays silent", async () => {
    // the connection the subscription rides on is coming back: the answer is on the backend
    vi.useFakeTimers();
    const server = watchedServer();
    const driver = await openServerPass(server.api, { ...base, state: reading });
    const decision = driver.decide(reading);
    await vi.advanceTimersByTimeAsync(SAFETY_READ_MS - 1);
    expect(server.counts.reads).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(await decision).toEqual({ kind: "run", phase: "reading", attempt: 1 });
    expect(server.counts).toEqual({ subscribed: 1, unsubscribed: 1, reads: 1 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reads the pass at once when the subscription fails, and fails with that read", async () => {
    const server = watchedServer();
    let fail: ((error: unknown) => void) | undefined;
    let ended = 0;
    server.api.watch = (_passId, _onChange, onError) => {
      fail = onError;
      return () => {
        ended++;
      };
    };
    const driver = await openServerPass(server.api, { ...base, state: reading });
    const decision = driver.decide(reading);
    await tick();
    fail?.(new Error("subscription lost"));
    expect(await decision).toEqual({ kind: "run", phase: "reading", attempt: 1 });
    expect(server.counts.reads).toBe(1);
    expect(ended).toBe(1);

    // with no subscription and no read, there is no way left to follow the pass
    await driver.report({ status: "completed", tools: [] });
    server.api.get = async () => {
      throw new Error("offline");
    };
    const next = driver.decide(planning);
    next.catch(() => undefined);
    await tick();
    fail?.(new Error("subscription lost"));
    await expect(next).rejects.toThrow("offline");
    expect(ended).toBe(2);
  });

  it("reads the pass again and again when the host gives no subscription", async () => {
    const server = fakeServer({ lag: 2 });
    let reads = 0;
    const read = server.api.get;
    server.api.get = async (id) => {
      reads++;
      return read(id);
    };
    expect(server.api.watch).toBeUndefined();
    const driver = await openServerPass(server.api, { ...base, state: reading });
    expect(await driver.decide(reading)).toEqual({ kind: "run", phase: "reading", attempt: 1 });
    expect(reads).toBe(3);
  });
});

describe("a whole pass through the backend's driver", () => {
  const callIn = async (
    run: PhaseRun,
    app: FakeApp,
    name: string,
    args: Record<string, unknown> = {},
  ) => {
    if (!run.phase.tools.includes(name)) throw new Error(`${name} is not offered`);
    const tool = AGENT_TOOLS.find((t) => t.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    const result = await tool.run(args, app.ctx);
    const text = result.content.find((c) => c.type === "text");
    return text && text.type === "text" ? JSON.parse(text.text) : null;
  };

  /**
   * A takeoff, the backend's pass and a model that does each phase's work, driven together,
   * however the driver follows the backend (reads, or the host's subscription).
   */
  function passUnderTest(server: ReturnType<typeof fakeServer> = fakeServer({ lag: 1 })) {
    // the user chose to approve the plan: these passes wait for it on the backend
    const app = fakeApp({ origin: "builtin", reviewPlan: true });
    const ran: { phase: string; unit?: string; passId?: string; kickoff: string }[] = [];
    const runPhase = async (run: PhaseRun): Promise<PhaseTurn> => {
      ran.push({
        phase: run.phase.id,
        ...(run.unit ? { unit: run.unit.label } : {}),
        passId: run.passId,
        kickoff: run.kickoff,
      });
      const tools: string[] = [];
      const call = async (name: string, args: Record<string, unknown> = {}) => {
        const data = await callIn(run, app, name, args);
        tools.push(name);
        return data;
      };
      if (run.phase.id === "reading") {
        await call("update_inventory", {
          entries: [{ source: "Quadro: grelha (x1)", quantity: 1 }],
        });
        app.ctx.seen.record("d1", 0, { x: 0, y: 0, w: 1000, h: 800 }, 2);
        await call("write_handoff", { phase: "reading", text: "Carimbo: 1:50." });
      } else if (run.phase.id === "planning" && app.project().locations.length > 0) {
        // planning again: when the plan came back from the user, only what they asked changes
        if (app.project().aiWorkflow?.planRevision) await call("set_scale", { ratio: 75 });
        await call("request_plan_approval", { summary: "Plano revisto" });
      } else if (run.phase.id === "planning") {
        await call("set_scale", { ratio: 50 });
        await call("create_location", {
          name: "Sala",
          polygon: [
            { x: 0, y: 0 },
            { x: 200, y: 0 },
            { x: 200, y: 200 },
            { x: 0, y: 200 },
          ],
        });
        const item = await call("create_item", {
          name: "Grelha",
          kind: "count",
          discipline: "Exaustão",
          why_not_catalog: "teste",
        });
        const entry = app.project().aiWorkflow?.inventory[0].id;
        await call("update_inventory", { entries: [{ id: entry, item_id: item.item_id }] });
        await call("request_plan_approval", { summary: "Plano" });
      } else if (run.phase.id === "marking") {
        await call("add_markings", {
          item_id: app.project().items[0].id,
          points: [{ x: 10, y: 10 }],
        });
      } else {
        await call("review_takeoff");
        await call("finish_check", { report: "Uma grelha na Sala." });
      }
      return { status: "completed", tools };
    };
    const go = async () =>
      runPass({
        project: app.project,
        runPhase,
        driver: await openServerPass(server.api, {
          ...base,
          takeoffExternalId: "proj-a",
          state: passStep(app.project()),
          planApproved: app.project().aiWorkflow?.checkpoint?.status === "approved",
          approvedPlan: planSnapshot(app.project()),
          planRevision: app.project().aiWorkflow?.planRevision?.feedback,
        }),
      });
    return { app, server, ran, go };
  }

  it("runs the same phases, with each run filed under the pass", async () => {
    const { app, server, ran, go } = passUnderTest();
    expect(await go()).toEqual({ status: "awaiting_approval" });
    expect(server.pass()?.status).toBe("awaiting_approval");
    app.ctx.commit((p) => approvePlan(p, 1));
    expect(await go()).toEqual({ status: "done" });

    expect(ran.map((r) => r.phase)).toEqual(["reading", "planning", "marking", "checking"]);
    // the marking ran for the takeoff's one discipline, the unit the workflow's instruction named
    expect(ran.map((r) => r.unit)).toEqual([undefined, undefined, "Exaustão", undefined]);
    expect(ran[2].kickoff).toContain("Unidade de marcação desta conversa: Exaustão");
    expect(server.pass()?.markingUnits).toEqual([
      { id: "d:exaustao", label: "Exaustão", entries: 1, covered: 1, attempts: 1 },
    ]);
    expect(ran.every((r) => r.passId === "pass1")).toBe(true);
    expect(server.started).toHaveLength(1);
    expect(server.calls.filter((c) => c === "approve")).toHaveLength(1);
    expect(app.project().aiWorkflow?.finishedAt).toEqual(expect.any(Number));
    expect(app.project().aiWorkflow?.closing?.report).toBe("Uma grelha na Sala.");
    expect(server.reports.map((r) => r.report.status)).toEqual([
      "completed",
      "completed",
      "completed",
      "completed",
    ]);
    // what the user approved is kept on the pass
    expect(server.plan.approved).toEqual([
      { summary: "Plano", locations: 1, disciplines: 1, inventory: 1, notes: 0 },
    ]);
  });

  it("plans again in the same pass when the user sends the plan back, then goes on once approved", async () => {
    const { app, server, ran, go } = passUnderTest();
    expect(await go()).toEqual({ status: "awaiting_approval" });

    // the user's answer is not an approval: what to change, in their words
    app.ctx.commit((p) => requestPlanRevision(p, "A escala é 1:75.", 2));
    expect(await go()).toEqual({ status: "awaiting_approval" });
    expect(ran.map((r) => r.phase)).toEqual(["reading", "planning", "planning"]);
    expect(ran[2].kickoff).toContain("A escala é 1:75.");
    expect(server.plan).toEqual({ approved: [], revisions: ["A escala é 1:75."] });
    expect(server.calls).not.toContain("cancel");
    expect(server.calls).not.toContain("approve");
    expect(server.pass()).toMatchObject({ id: "pass1", status: "awaiting_approval" });
    // the new plan answered the feedback: it is not sent to the backend a second time
    expect(app.project().aiWorkflow?.planRevision).toBeUndefined();
    expect(app.project().aiWorkflow?.checkpoint).toMatchObject({
      status: "requested",
      summary: "Plano revisto",
    });

    app.ctx.commit((p) => approvePlan(p, 3));
    expect(await go()).toEqual({ status: "done" });
    expect(ran.map((r) => r.phase)).toEqual([
      "reading",
      "planning",
      "planning",
      "marking",
      "checking",
    ]);
    // one pass from the first reading to the end
    expect(server.started).toHaveLength(1);
    expect(ran.every((r) => r.passId === "pass1")).toBe(true);
    expect(server.plan.revisions).toHaveLength(1);
    expect(server.plan.approved).toEqual([
      { summary: "Plano revisto", locations: 1, disciplines: 1, inventory: 1, notes: 0 },
    ]);
  });

  it("starts another pass for a plan reopened in the chat, even after one was sent back", async () => {
    const { app, server, go } = passUnderTest();
    expect(await go()).toEqual({ status: "awaiting_approval" });
    app.ctx.commit((p) => requestPlanRevision(p, "A escala é 1:75.", 2));
    expect(await go()).toEqual({ status: "awaiting_approval" });

    // corrected in the free chat instead: the inventory changes under the plan that waits
    const tool = AGENT_TOOLS.find((t) => t.name === "update_inventory");
    await tool?.run({ entries: [{ source: "Chamada: veneziana", note: "por outros" }] }, app.ctx);
    expect(app.project().aiWorkflow?.checkpoint).toBeUndefined();
    expect(app.project().aiWorkflow?.planRevision).toBeUndefined();

    expect(await go()).toEqual({ status: "awaiting_approval" });
    // nobody answered that plan: its pass ends and another takes over
    expect(server.calls.filter((c) => c === "revise")).toHaveLength(1);
    expect(server.calls).toContain("cancel");
    expect(server.started).toHaveLength(2);
    expect(server.plan.approved).toEqual([]);
  });

  it("runs them the same following the host's subscription, with no read of the pass", async () => {
    const server = watchedServer({ decides: true });
    const { app, ran, go } = passUnderTest(server);
    expect(await go()).toEqual({ status: "awaiting_approval" });
    app.ctx.commit((p) => approvePlan(p, 1));
    expect(await go()).toEqual({ status: "done" });
    expect(ran.map((r) => r.phase)).toEqual(["reading", "planning", "marking", "checking"]);
    expect(ran.every((r) => r.passId === "pass1")).toBe(true);
    expect(server.counts.reads).toBe(0);
    expect(server.counts.unsubscribed).toBe(server.counts.subscribed);
  });
});

describe("a pass whose reading runs on the server", () => {
  const sheet = { w: 1000, h: 800 };
  const twoPages: FakeDoc = { sizes: [sheet, sheet] };

  /**
   * A takeoff of two sheets, the backend's pass with the reading on the server granted, and the
   * steps the store takes (`runAgentPass`): the pass starts, asks for the server's reading when
   * it may, the editor hands the pages over and applies what comes back, and the phases run.
   * The model here only does the reading conversation; the pass stops at the plan.
   */
  function readingUnderTest(
    opts: {
      /** The company's setting as the editor knows it. */
      enabled?: boolean;
      server?: Parameters<typeof fakeServer>[0];
      doc?: FakeDoc;
      signal?: AbortSignal;
      onProgress?: (progress: ReadingProgress) => void;
    } = {},
  ) {
    const server = fakeServer({ serverReading: {}, ...opts.server });
    const app = fakeApp({ origin: "builtin", doc: opts.doc ?? twoPages });
    const ran: { phase: string; kickoff: string; seenBefore: number[] }[] = [];
    const outcomes: ServerReadingOutcome[] = [];
    const progress: ReadingProgress[] = [];
    const seen = async () => {
      const { sizes } = await app.ctx.doc(app.project().drawings[0]);
      return sizes.map((size, page) => app.ctx.seen.coverage("d1", page, size).seen);
    };
    const call = async (name: string, args: Record<string, unknown>) => {
      const tool = AGENT_TOOLS.find((t) => t.name === name);
      if (!tool) throw new Error(`no tool ${name}`);
      await tool.run(args, app.ctx);
    };
    const runPhase = async (run: PhaseRun): Promise<PhaseTurn> => {
      ran.push({ phase: run.phase.id, kickoff: run.kickoff, seenBefore: await seen() });
      if (run.phase.id !== "reading") return { status: "aborted", tools: [] };
      // reads every sheet (what was seen already costs nothing), records what the inventory
      // lacks and closes the reading
      const { sizes } = await app.ctx.doc(app.project().drawings[0]);
      for (const [page, size] of sizes.entries()) {
        app.ctx.seen.record("d1", page, { x: 0, y: 0, ...size }, 2, size);
      }
      if (!app.project().aiWorkflow?.inventory.length) {
        await call("update_inventory", {
          entries: [{ source: "Quadro: grelha (x1)", quantity: 1 }],
        });
      }
      await call("write_handoff", { phase: "reading", text: "Carimbo: 1:50." });
      return { status: "completed", tools: ["write_handoff"] };
    };
    const go = async () => {
      app.ctx.commit(startPass);
      const serverReading = wantsServerReading(app.project(), opts.enabled ?? true);
      const driver = await openServerPass(server.api, {
        ...base,
        takeoffExternalId: "proj-a",
        state: passStep(app.project()),
        signal: opts.signal,
        serverReading,
      });
      if (driver.passId && serverReading) {
        outcomes.push(
          await readOnServer({
            api: server.reading,
            passId: driver.passId,
            ctx: app.ctx,
            signal: opts.signal,
            sleep: noSleep,
            now: () => 7,
            onProgress: (p) => {
              progress.push(p);
              opts.onProgress?.(p);
            },
          }),
        );
      }
      return runPass({ project: app.project, runPhase, driver });
    };
    return { app, server, ran, outcomes, progress, go };
  }

  it("applies what the server read in one edit and plans with no reading conversation", async () => {
    const { app, server, ran, outcomes, progress, go } = readingUnderTest();
    expect(await go()).toMatchObject({ status: "stopped", phase: "planning" });

    // every page went once, as readable pictures of the whole sheet
    expect(server.started).toEqual([{ takeoffExternalId: "proj-a", serverReading: true }]);
    expect(server.sent.map((p) => [p.drawingKey, p.page, p.tiles.length])).toEqual([
      ["d1", 0, 4],
      ["d1", 1, 4],
    ]);
    expect(app.views).toHaveLength(8);
    expect(app.views.every((v) => v.opts.maxPx / Math.max(v.region.w, v.region.h) >= 1.5)).toBe(
      true,
    );
    expect(progress).toEqual([
      { stage: "uploading", done: 0, total: 2 },
      { stage: "uploading", done: 1, total: 2 },
      { stage: "uploading", done: 2, total: 2 },
      { stage: "reading", total: 2 },
    ]);
    // the pictures do not outlive the reading
    expect(server.stored.size).toBe(0);

    expect(outcomes).toEqual([{ kind: "applied", read: 2, unread: 0, entries: 1, closed: true }]);
    const workflow = app.project().aiWorkflow;
    expect(workflow?.inventory).toEqual([
      {
        id: expect.any(String),
        source: "Quadro: grelha (x1)",
        quantity: 1,
        origin: { drawingId: "d1", page: 0, region: { x: 10, y: 20, w: 200, h: 40 } },
      },
    ]);
    expect(workflow?.handoffs?.reading).toContain("1:50");
    expect(workflow?.serverReading).toEqual({ at: 7, read: 2, unread: [] });
    // one undo step for the pass's start, one for everything the server read
    expect(app.commits).toBe(2);

    // the reading's exit holds: the first conversation of the pass is the plan's
    expect(ran.map((r) => r.phase)).toEqual(["planning"]);
    expect(ran[0].seenBefore).toEqual([1, 1]);
    expect(server.calls).toEqual(["active", "start", "pages", "state:planning", "phase:aborted"]);
  });

  it("leaves to the reading conversation the page the server could not read", async () => {
    const { app, server, ran, outcomes, go } = readingUnderTest({
      server: { serverReading: { unreadable: [1] } },
    });
    expect(await go()).toMatchObject({ status: "stopped", phase: "planning" });

    expect(outcomes).toEqual([{ kind: "applied", read: 1, unread: 1, entries: 1, closed: false }]);
    expect(ran.map((r) => r.phase)).toEqual(["reading", "planning"]);
    // the page that failed is not marked as read, and the conversation is told what is left
    expect(ran[0].seenBefore).toEqual([1, 0]);
    expect(ran[0].kickoff).toContain("A leitura no servidor já leu 1 página(s)");
    expect(ran[0].kickoff).toContain("planta.pdf, página 2");
    expect(ran[0].kickoff).toContain("1:50");
    expect(server.calls).toEqual([
      "active",
      "start",
      "pages",
      "state:reading",
      "phase:completed",
      "state:planning",
      "phase:aborted",
    ]);
    // the reading was closed by the conversation, over the inventory the server left
    const workflow = app.project().aiWorkflow;
    expect(workflow?.inventory).toHaveLength(1);
    expect(workflow?.inventory[0].origin).toMatchObject({ drawingId: "d1", page: 0 });
    expect(workflow?.handoffs?.reading).toBe("Carimbo: 1:50.");
    expect(workflow?.serverReading).toMatchObject({
      read: 1,
      unread: [{ drawingId: "d1", page: 1 }],
    });
  });

  it("changes nothing with the company's setting off", async () => {
    const { app, server, ran, outcomes, go } = readingUnderTest({ enabled: false });
    expect(await go()).toMatchObject({ status: "stopped", phase: "planning" });

    expect(server.started).toHaveLength(1);
    expect(server.started[0]).not.toHaveProperty("serverReading");
    expect(server.pass()?.reading).toBeUndefined();
    expect(outcomes).toEqual([]);
    expect(server.sent).toEqual([]);
    // no picture was rendered by the editor itself, and the pass ran as it always did
    expect(app.views).toEqual([]);
    expect(ran.map((r) => r.phase)).toEqual(["reading", "planning"]);
    expect(ran[0].kickoff).not.toContain("servidor");
    expect(server.calls).toEqual([
      "active",
      "start",
      "state:reading",
      "phase:completed",
      "state:planning",
      "phase:aborted",
    ]);
    expect(app.project().aiWorkflow?.serverReading).toBeUndefined();
  });

  it("changes nothing when the backend does not grant what the editor asked for", async () => {
    // the setting was turned off after the editor last fetched the agent's status
    const { app, server, ran, outcomes, go } = readingUnderTest({
      server: { serverReading: undefined },
    });
    expect(await go()).toMatchObject({ status: "stopped", phase: "planning" });
    expect(outcomes).toEqual([{ kind: "not_asked" }]);
    expect(server.sent).toEqual([]);
    expect(app.views).toEqual([]);
    expect(ran.map((r) => r.phase)).toEqual(["reading", "planning"]);
    expect(app.project().aiWorkflow?.serverReading).toBeUndefined();
  });

  it("reads in the browser, saying why, when the takeoff is over the bounds", async () => {
    const { app, server, ran, outcomes, go } = readingUnderTest({
      doc: { sizes: Array.from({ length: 41 }, () => sheet) },
    });
    expect(await go()).toMatchObject({ status: "stopped", phase: "planning" });

    expect(outcomes).toEqual([
      {
        kind: "not_used",
        reason: "o takeoff tem 41 páginas e a leitura no servidor lê até 40 por passada",
      },
    ]);
    // known from the pages' sizes: nothing was rendered or sent
    expect(app.views).toEqual([]);
    expect(server.sent).toEqual([]);
    expect(server.pass()?.reading).toMatchObject({ status: "skipped" });
    expect(server.calls.slice(0, 4)).toEqual(["active", "start", "skip", "state:reading"]);
    expect(ran.map((r) => r.phase)).toEqual(["reading", "planning"]);
    expect(ran[0].kickoff).not.toContain("servidor");
  });

  it("reads in the browser when the server refuses the reading, and does not ask again", async () => {
    // the message the proxy gives for the same refusal
    const refusal = "Orçamento mensal da empresa esgotado (US$ 100,00).";
    const { app, server, ran, outcomes, go } = readingUnderTest({
      server: { serverReading: { refusal } },
    });
    expect(await go()).toMatchObject({ status: "stopped", phase: "planning" });

    expect(outcomes).toEqual([
      {
        kind: "not_used",
        reason: "orçamento mensal da empresa esgotado (US$ 100,00)",
      },
    ]);
    expect(ran.map((r) => r.phase)).toEqual(["reading", "planning"]);
    expect(ran[0].seenBefore).toEqual([0, 0]);
    expect(ran[0].kickoff).not.toContain("servidor");
    expect(app.project().aiWorkflow?.serverReading).toEqual({ at: 7, read: 0, unread: [] });

    // Continuar passada: the next pass of this takeoff does not send the sheets a second time
    await go();
    expect(server.started).toHaveLength(2);
    expect(server.started[1]).not.toHaveProperty("serverReading");
    expect(outcomes).toHaveLength(1);
  });

  it("stops sending the pages the moment the user stops the pass", async () => {
    const stop = new AbortController();
    const { app, server, ran, go } = readingUnderTest({
      signal: stop.signal,
      onProgress: (p) => {
        if (p.stage === "uploading" && p.done === 1) stop.abort();
      },
    });
    await expect(go()).rejects.toBeInstanceOf(PassAbortedError);

    expect(server.sent).toHaveLength(1);
    // nothing was handed to the workflow, nothing reached the takeoff, no phase ran
    expect(server.calls).toEqual(["active", "start"]);
    expect(ran).toEqual([]);
    expect(app.project().aiWorkflow).toEqual({ inventory: [] });
    // the store then ends the pass, and its pictures leave with it
    await server.api.cancel("pass1");
    expect(server.stored.size).toBe(0);
  });

  it("ends a pass caught waiting for its pages by a reloaded page, and starts another", async () => {
    const { server, outcomes, go } = readingUnderTest({
      server: {
        existing: existing({
          expects: "readingPages",
          reading: { status: "uploading", pages: 3, done: 0, failed: 0, message: null },
        }),
      },
    });
    await go();
    // the pages of the pass that was left are not picked up half sent: all go again
    expect(server.calls.slice(0, 4)).toEqual(["active", "cancel", "start", "pages"]);
    expect(server.sent).toHaveLength(2);
    expect(outcomes).toMatchObject([{ kind: "applied", read: 2, closed: true }]);
  });
});
