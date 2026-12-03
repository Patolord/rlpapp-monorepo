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
import { openServerPass, type PassApi, PassServerError, type ServerPass } from "./serverDriver";

const reading: TakeoffPassState = {
  kind: "phase",
  phase: "reading",
  missing: ["The inventory is empty"],
};
const marking: TakeoffPassState = { kind: "phase", phase: "marking", missing: ["2 missing"] };

/**
 * The backend's pass as the editor sees it, with the workflow's rule (the same shared function)
 * applied when a state is reported. `lag` reads of the pass go by before a decision shows, as
 * the workflow takes a moment to run.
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
  const api: PassApi = {
    async start(args) {
      calls.push("start");
      started.push(args);
      pass = {
        id: `pass${started.length}`,
        status: "running",
        instruction: null,
        errorMessage: null,
      };
      return { passId: pass.id };
    },
    async active() {
      calls.push("active");
      return pass && (pass.status === "running" || pass.status === "awaiting_approval")
        ? pass
        : null;
    },
    async get() {
      if (!pass) throw new Error("no pass");
      if (pending && lagLeft-- <= 0) {
        pass = {
          ...pass,
          instruction: pending,
          status:
            pending.kind === "approval"
              ? "awaiting_approval"
              : pending.kind === "run"
                ? "running"
                : pending.kind,
        };
        pending = null;
      }
      return pass;
    },
    async reportState(_id, state) {
      calls.push(`state:${state.kind === "phase" ? state.phase : state.kind}`);
      const decision = decideTakeoffPassStep(state, attempts, runs);
      if (decision.kind === "run") {
        attempts[decision.phase] = decision.attempt;
        runs++;
      }
      pending = { seq: (pass?.instruction?.seq ?? 0) + 1, ...decision };
      lagLeft = opts.lag ?? 0;
    },
    async reportPhase(_id, seq, report) {
      calls.push(`phase:${report.status}`);
      reports.push({ seq, report });
      if (report.status !== "completed" && pass) pass = { ...pass, status: "stopped" };
    },
    async approvePlan() {
      calls.push("approve");
      if (pass) pass = { ...pass, status: "running" };
    },
    async cancel() {
      calls.push("cancel");
    },
  };
  return { api, calls, reports, started, pass: () => pass };
}

const noSleep = async () => {};

describe("the pass driven by the backend", () => {
  it("starts a pass, sends where the takeoff stands and runs what the workflow decides", async () => {
    const server = fakeServer({ lag: 2 });
    const driver = await openServerPass(server.api, {
      takeoffExternalId: "proj-a",
      takeoffName: "Obra A",
      workspaceId: "ws1",
      state: reading,
      sleep: noSleep,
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

  it("keeps the pass that waits for the approval, and approves it once the takeoff shows it", async () => {
    const waiting: ServerPass = {
      id: "pass9",
      status: "awaiting_approval",
      instruction: { seq: 4, kind: "approval" },
      errorMessage: null,
    };
    // the plan still waits on the takeoff: nothing to tell the backend
    const idle = fakeServer({ existing: waiting });
    const stillWaiting = await openServerPass(idle.api, {
      takeoffExternalId: "proj-a",
      state: { kind: "approval" },
      sleep: noSleep,
    });
    expect(stillWaiting.passId).toBe("pass9");
    expect(await stillWaiting.decide({ kind: "approval" })).toEqual({ kind: "approval" });
    expect(idle.calls).toEqual(["active"]);

    // the user approved in the editor: the approval goes to the workflow, and the pass goes on
    const server = fakeServer({ existing: waiting });
    const driver = await openServerPass(server.api, {
      takeoffExternalId: "proj-a",
      state: marking,
      sleep: noSleep,
    });
    expect(driver.passId).toBe("pass9");
    expect(await driver.decide(marking)).toEqual({ kind: "run", phase: "marking", attempt: 1 });
    expect(server.calls).toEqual(["active", "approve", "state:marking"]);
    await driver.report({ status: "completed", tools: [] });
    expect(server.reports[0].seq).toBe(5);
  });

  it("closes a pass left in the middle of a run and starts a new one", async () => {
    const server = fakeServer({
      existing: {
        id: "pass3",
        status: "running",
        instruction: { seq: 2, kind: "run", phase: "reading", attempt: 2 },
        errorMessage: null,
      },
    });
    const driver = await openServerPass(server.api, {
      takeoffExternalId: "proj-a",
      state: reading,
      sleep: noSleep,
    });
    // the page was reloaded during that run: its report will never come, so it is closed
    expect(server.reports).toEqual([{ seq: 2, report: { status: "aborted", tools: [] } }]);
    expect(server.calls).toEqual(["active", "phase:aborted", "start"]);
    expect(driver.passId).toBe("pass1");
  });

  it("passes on stuck and done, and reports an interrupted run", async () => {
    const server = fakeServer();
    const driver = await openServerPass(server.api, { state: reading, sleep: noSleep });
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
    const second = await openServerPass(other.api, { state: { kind: "done" }, sleep: noSleep });
    expect(await second.decide({ kind: "done" })).toEqual({ kind: "done" });
  });

  it("gives up with a message for the user when the backend does not answer or fails", async () => {
    const silent = fakeServer({ lag: 1_000_000 });
    const driver = await openServerPass(silent.api, {
      state: reading,
      sleep: noSleep,
      timeoutMs: 2000,
    });
    await expect(driver.decide(reading)).rejects.toThrow(PassServerError);
    await expect(driver.decide(reading)).rejects.toThrow("não respondeu");

    const failing = fakeServer({ lag: 1_000_000 });
    const broken = await openServerPass(failing.api, { state: reading, sleep: noSleep });
    const real = failing.api.get;
    failing.api.get = async (id) => ({
      ...(await real(id)),
      status: "error",
      errorMessage: "boom",
    });
    await expect(broken.decide(reading)).rejects.toThrow("falhou no servidor: boom");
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
      }
      return { status: "completed", tools };
    };
    const go = async () =>
      runPass({
        project: app.project,
        commit: app.ctx.commit,
        runPhase,
        driver: await openServerPass(server.api, {
          takeoffExternalId: "proj-a",
          state: passStep(app.project()),
          sleep: noSleep,
        }),
        now: () => 7,
      });

    expect(await go()).toEqual({ status: "awaiting_approval" });
    expect(server.pass()?.status).toBe("awaiting_approval");
    app.ctx.commit((p) => approvePlan(p, 1));
    expect(await go()).toEqual({ status: "done" });

    expect(ran.map((r) => r.phase)).toEqual(["reading", "planning", "marking", "checking"]);
    expect(ran.every((r) => r.passId === "pass1")).toBe(true);
    expect(server.started).toHaveLength(1);
    expect(server.calls).toContain("approve");
    expect(app.project().aiWorkflow?.finishedAt).toBe(7);
    expect(server.reports.map((r) => r.report.status)).toEqual([
      "completed",
      "completed",
      "completed",
      "completed",
    ]);
  });
});
