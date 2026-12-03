import {
  decideTakeoffPassStep,
  type TakeoffPassAttempts,
  type TakeoffPassPhaseReport,
  type TakeoffPassState,
} from "@rlpapp/shared/takeoff/agentPass";
import { describe, expect, it } from "vitest";
import { type FakeApp, fakeApp } from "../testContext";
import { AGENT_TOOLS } from "../tools";
import { approvePlan, passStep } from "../workflow";
import { type PhaseRun, type PhaseTurn, runPass } from "./runner";
import {
  openServerPass,
  PassAbortedError,
  type PassApi,
  PassServerError,
  type ServerPass,
} from "./serverDriver";

const reading: TakeoffPassState = {
  kind: "phase",
  phase: "reading",
  missing: ["The inventory is empty"],
};
const planning: TakeoffPassState = { kind: "phase", phase: "planning", missing: ["no plan"] };
const marking: TakeoffPassState = { kind: "phase", phase: "marking", missing: ["2 missing"] };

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
function fakeServer(opts: { lag?: number; existing?: ServerPass } = {}) {
  const calls: string[] = [];
  const reports: { seq: number; report: TakeoffPassPhaseReport }[] = [];
  const attempts: TakeoffPassAttempts = {};
  let runs = 0;
  let pass: ServerPass | null = opts.existing ?? null;
  let pending: ServerPass["instruction"] = null;
  let lagLeft = 0;
  const started: Record<string, unknown>[] = [];
  const active = () => pass?.status === "running" || pass?.status === "awaiting_approval";
  const api: PassApi = {
    async start(args) {
      calls.push("start");
      started.push(args);
      pass = existing({ id: `pass${started.length}` });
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
      const decision = decideTakeoffPassStep(state, attempts, runs);
      if (decision.kind === "run") {
        attempts[decision.phase] = decision.attempt;
        runs++;
      }
      pass = { ...pass, expects: null };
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
    async approvePlan() {
      if (pass?.expects !== "planApproval") throw new Error("no plan awaits approval");
      calls.push("approve");
      pass = { ...pass, status: "running", expects: "takeoffState" };
    },
    async cancel() {
      calls.push("cancel");
      if (pass) pass = { ...pass, status: "canceled", expects: null };
    },
  };
  return { api, calls, reports, started, pass: () => pass };
}

const noSleep = async () => {};
const base = { sleep: noSleep, planApproved: false };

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

  it("runs the same phases, with each run filed under the pass", async () => {
    const app = fakeApp();
    const server = fakeServer({ lag: 1 });
    const ran: { phase: string; passId?: string }[] = [];
    const runPhase = async (run: PhaseRun): Promise<PhaseTurn> => {
      ran.push({ phase: run.phase.id, passId: run.passId });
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
        }),
      });

    expect(await go()).toEqual({ status: "awaiting_approval" });
    expect(server.pass()?.status).toBe("awaiting_approval");
    app.ctx.commit((p) => approvePlan(p, 1));
    expect(await go()).toEqual({ status: "done" });

    expect(ran.map((r) => r.phase)).toEqual(["reading", "planning", "marking", "checking"]);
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
  });
});
