import workflowTest from "@convex-dev/workflow/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_TAKEOFF_AGENT_SETTINGS } from "@rlpapp/shared/takeoff/agentModels";
import {
  decideTakeoffPassStep,
  TAKEOFF_PASS_MAX_PLAN_REVISIONS,
  TAKEOFF_PASS_MAX_RUNS,
  TAKEOFF_PASS_MAX_UNITS,
  takeoffPassMaxRuns,
  takeoffPassPhase,
  type TakeoffPassState,
  type TakeoffPassUnit,
} from "@rlpapp/shared/takeoff/agentPass";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { setup, withUser } from "./helpers";

const reading: TakeoffPassState = {
  kind: "phase",
  phase: "reading",
  missing: ["The inventory is empty"],
};
const marking: TakeoffPassState = {
  kind: "phase",
  phase: "marking",
  missing: ["Grelha: the sheet asks for 2 and 0 are marked"],
};
const checking: TakeoffPassState = { kind: "phase", phase: "checking", missing: [] };

const exaust: TakeoffPassUnit = { id: "d:exaustao", label: "Exaustão" };
const infra: TakeoffPassUnit = { id: "d:infra ac", label: "Infra AC" };
/** A marcação como o editor relata com unidades: `unit` é a próxima a rodar. */
const markingOf = (
  unit: TakeoffPassUnit,
  covered: [number, number] = [0, 0]
): TakeoffPassState => ({
  kind: "phase",
  phase: "marking",
  missing: [`${unit.label}: falta marcar`],
  marking: {
    unit,
    remaining: covered.filter((n) => n < 2).length,
    units: [
      { ...exaust, entries: 2, covered: covered[0] },
      { ...infra, entries: 2, covered: covered[1] },
    ],
  },
});
const planning: TakeoffPassState = {
  kind: "phase",
  phase: "planning",
  missing: ["The plan has not been put to the user"],
};

describe("decideTakeoffPassStep", () => {
  test("runs the phase the takeoff calls for, counting its attempts", () => {
    expect(decideTakeoffPassStep(reading, {}, 0)).toEqual({
      kind: "run",
      phase: "reading",
      attempt: 1,
    });
    expect(decideTakeoffPassStep(reading, { reading: 2 }, 2)).toEqual({
      kind: "run",
      phase: "reading",
      attempt: 3,
    });
    expect(decideTakeoffPassStep({ kind: "approval" }, {}, 2)).toEqual({ kind: "approval" });
    expect(decideTakeoffPassStep({ kind: "done" }, {}, 4)).toEqual({ kind: "done" });
  });

  test("stops as stuck when a phase used its runs or the pass its total", () => {
    const max = takeoffPassPhase("reading").maxAttempts;
    expect(decideTakeoffPassStep(reading, { reading: max }, max)).toEqual({
      kind: "stuck",
      phase: "reading",
      missing: ["The inventory is empty"],
    });
    expect(decideTakeoffPassStep(marking, {}, TAKEOFF_PASS_MAX_RUNS)).toMatchObject({
      kind: "stuck",
      phase: "marking",
    });
  });
});

describe("takeoffAgentPass workflow", () => {
  // Enquanto o handler de um workflow roda, o componente troca `process` por
  // undefined (determinismo). No teste tudo divide o mesmo escopo global, e o
  // carregador de módulos do vitest lê `process.platform` a cada função que o
  // convex-test carrega: sem isto, o primeiro passo do workflow quebra. A
  // escrita é interceptada, como o componente prevê para ambientes de teste.
  const realProcess = globalThis.process;
  const processDescriptor = Object.getOwnPropertyDescriptor(globalThis, "process");

  beforeEach(() => {
    vi.useFakeTimers();
    // o workpool do componente registra um relatório a cada volta do seu laço
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "debug").mockImplementation(() => undefined);
    Object.defineProperty(globalThis, "process", {
      configurable: true,
      get: () => realProcess,
      set: () => undefined,
    });
  });
  afterEach(() => {
    if (processDescriptor) Object.defineProperty(globalThis, "process", processDescriptor);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function seed() {
    const t = setup();
    workflowTest.register(t);
    const asAdmin = await withUser(t, { clerkId: "admin_1", name: "Admin", roles: ["admin"] });
    const asAna = await withUser(t, { clerkId: "est_1", name: "Ana", roles: ["takeoff"] });
    const asBia = await withUser(t, { clerkId: "est_2", name: "Bia", roles: ["takeoff"] });
    const asDenied = await withUser(t, {
      clerkId: "est_denied",
      name: "Sem IA",
      roles: ["takeoff"],
      permissionDenials: ["takeoff.agente"],
    });
    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...DEFAULT_TAKEOFF_AGENT_SETTINGS,
      enabled: true,
    });
    /** Deixa o workflow andar até esperar o próximo evento. */
    const settle = () => t.finishAllScheduledFunctions(() => vi.runAllTimers());
    return { t, asAdmin, asAna, asBia, asDenied, settle };
  }

  type Client = Awaited<ReturnType<typeof seed>>["asAna"];
  const view = (as: Client, passId: Id<"takeoffAgentPasses">) =>
    as.query(api.takeoffAgentPass.get, { passId });

  test("drives the pass: the editor reports, the workflow decides, and waits for the approval", async () => {
    const { asAna, settle } = await seed();
    const { passId } = await asAna.mutation(api.takeoffAgentPass.startPass, {
      takeoffExternalId: "proj-lorena",
      takeoffName: "Obra Lorena",
    });
    await settle();
    // nothing to do until the editor says where the takeoff stands
    expect(await view(asAna, passId)).toMatchObject({ status: "running", instruction: null });

    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: reading });
    await settle();
    let pass = await view(asAna, passId);
    expect(pass).toMatchObject({ status: "running", phase: "reading", runs: 1 });
    expect(pass.instruction).toEqual({ seq: 1, kind: "run", phase: "reading", attempt: 1 });

    // the phase run belongs to the pass: its cost and turns are found by phase
    const run = await asAna.mutation(api.takeoffAgent.startRun, {
      takeoffExternalId: "proj-lorena",
      passId,
      passPhase: "reading",
    });
    expect(run.runId).toBeDefined();

    await asAna.mutation(api.takeoffAgentPass.reportPhase, {
      passId,
      seq: 1,
      status: "completed",
      unfinished: false,
      tools: ["update_inventory", "write_handoff"],
    });
    await asAna.mutation(api.takeoffAgentPass.reportState, {
      passId,
      state: { kind: "approval" },
    });
    await settle();
    pass = await view(asAna, passId);
    expect(pass).toMatchObject({ status: "awaiting_approval", phase: "planning" });
    expect(pass.instruction).toEqual({ seq: 2, kind: "approval" });
    expect(pass.approvedAt).toBeNull();

    await asAna.mutation(api.takeoffAgentPass.approvePlan, { passId });
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: marking });
    await settle();
    pass = await view(asAna, passId);
    expect(pass).toMatchObject({ status: "running", phase: "marking", runs: 2 });
    expect(pass.instruction).toEqual({ seq: 3, kind: "run", phase: "marking", attempt: 1 });
    expect(pass.approvedAt).not.toBeNull();

    await asAna.mutation(api.takeoffAgentPass.reportPhase, {
      passId,
      seq: 3,
      status: "completed",
      unfinished: false,
      tools: ["add_markings"],
    });
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: checking });
    await settle();
    expect((await view(asAna, passId)).instruction).toEqual({
      seq: 4,
      kind: "run",
      phase: "checking",
      attempt: 1,
    });

    await asAna.mutation(api.takeoffAgentPass.reportPhase, {
      passId,
      seq: 4,
      status: "completed",
      unfinished: false,
      tools: ["review_takeoff"],
    });
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: { kind: "done" } });
    await settle();
    pass = await view(asAna, passId);
    expect(pass).toMatchObject({ status: "done", runs: 3 });
    expect(pass.instruction).toEqual({ seq: 5, kind: "done" });
    expect(pass.endedAt).not.toBeNull();
    expect(await asAna.query(api.takeoffAgentPass.active, { takeoffExternalId: "proj-lorena" })).toBeNull();
  });

  test("counts the runs in the backend and stops a phase that does not get done", async () => {
    const { asAna, settle } = await seed();
    const { passId } = await asAna.mutation(api.takeoffAgentPass.startPass, {
      takeoffExternalId: "proj-a",
    });
    const max = takeoffPassPhase("reading").maxAttempts;
    for (let attempt = 1; attempt <= max; attempt++) {
      await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: reading });
      await settle();
      const { instruction } = await view(asAna, passId);
      expect(instruction).toMatchObject({ kind: "run", phase: "reading", attempt });
      await asAna.mutation(api.takeoffAgentPass.reportPhase, {
        passId,
        seq: instruction?.seq ?? -1,
        status: "completed",
        unfinished: true,
        tools: [],
      });
    }
    // the editor still reports the reading as open: the pass does not run it a fifth time
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: reading });
    await settle();
    const pass = await view(asAna, passId);
    expect(pass).toMatchObject({ status: "stuck", phase: "reading", runs: max });
    expect(pass.instruction).toMatchObject({
      kind: "stuck",
      phase: "reading",
      missing: ["The inventory is empty"],
    });
    await expect(
      asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: reading })
    ).rejects.toThrow("já foi encerrada");
  });

  /** Runs the instruction the pass holds to its end, as the editor reports a phase run. */
  async function finishRun(as: Client, passId: Id<"takeoffAgentPasses">) {
    const { instruction } = await view(as, passId);
    await as.mutation(api.takeoffAgentPass.reportPhase, {
      passId,
      seq: instruction?.seq ?? -1,
      status: "completed",
      unfinished: false,
      tools: [],
    });
  }

  test("runs the marking one unit at a time: the instruction carries the unit, and each unit has its own runs", async () => {
    const { t, asAna, asAdmin, settle } = await seed();
    const { passId } = await asAna.mutation(api.takeoffAgentPass.startPass, {
      takeoffExternalId: "proj-units",
    });
    const step = async (state: TakeoffPassState) => {
      await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state });
      await settle();
      return await view(asAna, passId);
    };
    expect((await view(asAna, passId)).markingUnits).toEqual([]);

    let pass = await step(markingOf(exaust));
    expect(pass.instruction).toEqual({
      seq: 1,
      kind: "run",
      phase: "marking",
      attempt: 1,
      unit: exaust,
    });
    expect(pass.markingUnits).toEqual([
      { ...exaust, entries: 2, covered: 0, attempts: 1 },
      { ...infra, entries: 2, covered: 0, attempts: 0 },
    ]);

    // the run of the unit is filed with the unit's name, next to the phase
    const run = await asAna.mutation(api.takeoffAgent.startRun, {
      takeoffExternalId: "proj-units",
      passId,
      passPhase: "marking",
      passUnit: `  Exaustão ${"x".repeat(200)}`,
    });
    const stored = await t.run((ctx) => ctx.db.get("takeoffAgentRuns", run.runId));
    expect(stored?.passPhase).toBe("marking");
    expect(stored?.passUnit).toHaveLength(80);
    expect(stored?.passUnit?.startsWith("Exaustão x")).toBe(true);
    const now = Date.now();
    const dashboard = await asAdmin.query(api.takeoffAgent.getDashboard, { now });
    expect(dashboard.recentRuns[0]).toMatchObject({ passPhase: "marking", passUnit: stored?.passUnit });
    const detail = await asAdmin.query(api.takeoffAgent.getRunDetail, { runId: run.runId, now });
    expect(detail.run).toMatchObject({ passPhase: "marking", passUnit: stored?.passUnit });
    // a unit only names a run of the marking inside a pass
    const reading = await asAna.mutation(api.takeoffAgent.startRun, {
      passId,
      passPhase: "reading",
      passUnit: "Exaustão",
    });
    const loose = await asAna.mutation(api.takeoffAgent.startRun, { passUnit: "Exaustão" });
    for (const other of [reading, loose]) {
      const row = await t.run((ctx) => ctx.db.get("takeoffAgentRuns", other.runId));
      expect(row?.passUnit).toBeUndefined();
      expect(
        (await asAdmin.query(api.takeoffAgent.getRunDetail, { runId: other.runId, now })).run
          .passUnit
      ).toBeNull();
    }

    // the first unit is done: the next starts from its own first run
    await finishRun(asAna, passId);
    pass = await step(markingOf(infra, [2, 0]));
    expect(pass.instruction).toEqual({
      seq: 2,
      kind: "run",
      phase: "marking",
      attempt: 1,
      unit: infra,
    });

    // it does not get done: it is run again by itself, up to the runs of one unit
    const max = takeoffPassPhase("marking").maxAttempts;
    for (let attempt = 2; attempt <= max; attempt++) {
      await finishRun(asAna, passId);
      pass = await step(markingOf(infra, [2, 1]));
      expect(pass.instruction).toMatchObject({ kind: "run", phase: "marking", attempt, unit: infra });
    }
    expect(pass).toMatchObject({ status: "running", phase: "marking", runs: 1 + max });
    expect(pass.markingUnits).toEqual([
      { ...exaust, entries: 2, covered: 2, attempts: 1 },
      { ...infra, entries: 2, covered: 1, attempts: max },
    ]);
    const counted = await t.run((ctx) => ctx.db.get("takeoffAgentPasses", passId));
    expect(counted?.attempts).toEqual({ marking: 1 + max });
    expect(counted?.unitAttempts).toEqual([
      { ...exaust, attempts: 1 },
      { ...infra, attempts: max },
    ]);

    // the unit used its runs: the pass is stuck, and says on which unit
    await finishRun(asAna, passId);
    pass = await step(markingOf(infra, [2, 1]));
    expect(pass).toMatchObject({ status: "stuck", phase: "marking", runs: 1 + max });
    expect(pass.instruction).toEqual({
      seq: 2 + max,
      kind: "stuck",
      phase: "marking",
      missing: ["Infra AC: falta marcar"],
      unit: infra,
    });
  });

  test("lets the total of runs grow with the units the marking runs", async () => {
    const { asAna, settle } = await seed();
    const { passId } = await asAna.mutation(api.takeoffAgentPass.startPass, {
      takeoffExternalId: "proj-many",
    });
    // more units than the pass's total for one unit, each done in one run
    const units = TAKEOFF_PASS_MAX_RUNS + 2;
    for (let n = 1; n <= units; n++) {
      const unit = { id: `d:u${n}`, label: `Disciplina ${n}` };
      await asAna.mutation(api.takeoffAgentPass.reportState, {
        passId,
        state: {
          kind: "phase",
          phase: "marking",
          missing: [],
          marking: { unit, remaining: units - n + 1, units: [{ ...unit, entries: 1, covered: 0 }] },
        },
      });
      await settle();
      expect((await view(asAna, passId)).instruction).toMatchObject({
        kind: "run",
        attempt: 1,
        unit,
      });
      await finishRun(asAna, passId);
    }
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: checking });
    await settle();
    expect(await view(asAna, passId)).toMatchObject({
      status: "running",
      phase: "checking",
      runs: units + 1,
    });
    expect(takeoffPassMaxRuns(units)).toBeGreaterThan(units + 1);
  });

  test("bounds what the editor reports of the units before it reaches the workflow", async () => {
    const { asAna, settle } = await seed();
    const { passId } = await asAna.mutation(api.takeoffAgentPass.startPass, {
      takeoffExternalId: "proj-clip",
    });
    const long = { id: ` d:${"i".repeat(300)} `, label: `  Disciplina ${"n".repeat(500)}  ` };
    await asAna.mutation(api.takeoffAgentPass.reportState, {
      passId,
      state: {
        kind: "phase",
        phase: "marking",
        missing: ["falta"],
        marking: {
          unit: long,
          remaining: 1e12,
          units: [
            { ...long, entries: 7.9, covered: 30 },
            { id: "  ", label: "sem identificador", entries: 1, covered: 0 },
            { id: "d:b", label: "   ", entries: -4, covered: Number.NaN },
            ...Array.from({ length: 100 }, (_, i) => ({
              id: `d:x${i}`,
              label: `X${i}`,
              entries: 1,
              covered: 0,
            })),
          ],
        },
      },
    });
    await settle();
    const pass = await view(asAna, passId);
    const unit = pass.instruction?.unit;
    expect(unit?.id).toHaveLength(64);
    expect(unit?.id.startsWith("d:iii")).toBe(true);
    expect(unit?.label).toHaveLength(80);
    expect(unit?.label.startsWith("Disciplina nnn")).toBe(true);
    // the list is cut, a unit with no id is dropped, and the counts are whole and coherent
    expect(pass.markingUnits).toHaveLength(TAKEOFF_PASS_MAX_UNITS * 2 - 1);
    expect(pass.markingUnits[0]).toEqual({ ...unit, entries: 7, covered: 7, attempts: 1 });
    expect(pass.markingUnits[1]).toEqual({
      id: "d:b",
      label: "d:b",
      entries: 0,
      covered: 0,
      attempts: 0,
    });

    // a list with nothing valid in it is no list: the marking is counted per phase
    await finishRun(asAna, passId);
    await asAna.mutation(api.takeoffAgentPass.reportState, {
      passId,
      state: {
        kind: "phase",
        phase: "marking",
        missing: ["falta"],
        marking: { unit: { id: "", label: "x" }, remaining: 0, units: [] },
      },
    });
    await settle();
    expect((await view(asAna, passId)).instruction).toEqual({
      seq: 2,
      kind: "run",
      phase: "marking",
      attempt: 2,
    });
  });

  test("goes on with a pass counted per phase before the units, and with an editor that reports none", async () => {
    const { t, asAna, settle } = await seed();
    const { passId } = await asAna.mutation(api.takeoffAgentPass.startPass, {
      takeoffExternalId: "proj-old",
    });
    // as a pass saved before the change: three runs of the marking, none of them a unit's
    await t.run((ctx) =>
      ctx.db.patch("takeoffAgentPasses", passId, {
        attempts: { reading: 1, planning: 1, marking: 3 },
        runs: 5,
      })
    );
    const before = await view(asAna, passId);
    expect(before).toMatchObject({ runs: 5, markingUnits: [] });

    // the editor now reports units: this one starts from its first run, and the total goes on
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: markingOf(exaust) });
    await settle();
    let pass = await view(asAna, passId);
    expect(pass.instruction).toEqual({
      seq: 1,
      kind: "run",
      phase: "marking",
      attempt: 1,
      unit: exaust,
    });
    expect(pass.runs).toBe(6);
    const stored = await t.run((ctx) => ctx.db.get("takeoffAgentPasses", passId));
    expect(stored?.attempts).toEqual({ reading: 1, planning: 1, marking: 4 });
    expect(stored?.unitAttempts).toEqual([{ ...exaust, attempts: 1 }]);

    // an editor from before the units reports the marking with none: counted per phase, and
    // the phase's four runs are used up
    await finishRun(asAna, passId);
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: marking });
    await settle();
    pass = await view(asAna, passId);
    expect(pass).toMatchObject({ status: "stuck", phase: "marking" });
    expect(pass.instruction).toEqual({
      seq: 2,
      kind: "stuck",
      phase: "marking",
      missing: ["Grelha: the sheet asks for 2 and 0 are marked"],
    });
    // what the units were when last reported stays on the pass
    expect(pass.markingUnits).toEqual([
      { ...exaust, entries: 2, covered: 0, attempts: 1 },
      { ...infra, entries: 2, covered: 0, attempts: 0 },
    ]);
  });

  test("keeps the unit on the instruction of a marking run that was interrupted", async () => {
    const { asAna, settle } = await seed();
    const { passId } = await asAna.mutation(api.takeoffAgentPass.startPass, {
      takeoffExternalId: "proj-stop",
    });
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: markingOf(infra) });
    await settle();
    await asAna.mutation(api.takeoffAgentPass.reportPhase, {
      passId,
      seq: 1,
      status: "aborted",
      unfinished: false,
      tools: [],
    });
    await settle();
    const pass = await view(asAna, passId);
    expect(pass).toMatchObject({ status: "stopped", phase: "marking" });
    expect(pass.instruction).toMatchObject({ seq: 2, kind: "stopped", phase: "marking", unit: infra });
  });

  test("ends the pass where a run was interrupted, and ignores a report of no current run", async () => {
    const { asAna, settle } = await seed();
    const { passId } = await asAna.mutation(api.takeoffAgentPass.startPass, {
      takeoffExternalId: "proj-a",
    });
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: reading });
    await settle();
    // a report for an instruction that is not the current one changes nothing
    await asAna.mutation(api.takeoffAgentPass.reportPhase, {
      passId,
      seq: 99,
      status: "completed",
      unfinished: false,
      tools: [],
    });
    await settle();
    expect(await view(asAna, passId)).toMatchObject({ status: "running", runs: 1 });

    await asAna.mutation(api.takeoffAgentPass.reportPhase, {
      passId,
      seq: 1,
      status: "aborted",
      unfinished: false,
      tools: [],
    });
    await settle();
    const pass = await view(asAna, passId);
    expect(pass).toMatchObject({ status: "stopped", phase: "reading" });
    expect(pass.instruction).toMatchObject({ seq: 2, kind: "stopped", phase: "reading" });
  });

  test("tells when the pass last showed it is being driven, through a long phase run too", async () => {
    const { asAna, settle } = await seed();
    const { passId } = await asAna.mutation(api.takeoffAgentPass.startPass, {
      takeoffExternalId: "proj-a",
    });
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: reading });
    await settle();
    // the workflow's decision is the last thing that happened to the pass
    const decided = await view(asAna, passId);
    expect(decided.lastActivityAt).toBeGreaterThanOrEqual(decided.startedAt);
    expect(decided.lastActivityAt).toBeLessThanOrEqual(Date.now());

    // the phase runs in the editor and no event reaches the pass meanwhile: its run is what
    // shows that someone is driving it
    vi.setSystemTime(Date.now() + 2 * 60_000);
    const run = await asAna.mutation(api.takeoffAgent.startRun, {
      takeoffExternalId: "proj-a",
      passId,
      passPhase: "reading",
    });
    expect((await view(asAna, passId)).lastActivityAt).toBe(Date.now());

    // each model call of the run counts, from the moment it begins
    vi.setSystemTime(Date.now() + 60_000);
    const turn = await asAna.mutation(internal.takeoffAgent.authorizeTurn, { runId: run.runId });
    expect(turn.ok).toBe(true);
    const calledAt = Date.now();
    expect((await view(asAna, passId)).lastActivityAt).toBe(calledAt);
    expect(
      await asAna.query(api.takeoffAgentPass.active, { takeoffExternalId: "proj-a" })
    ).toMatchObject({ id: passId, status: "running", lastActivityAt: calledAt });

    // the tab was closed: the pass stays running, and the time stays where it was
    vi.setSystemTime(Date.now() + 30 * 60_000);
    expect(
      await asAna.query(api.takeoffAgentPass.active, { takeoffExternalId: "proj-a" })
    ).toMatchObject({ status: "running", lastActivityAt: calledAt });
  });

  test("takes each event once and only when it is the one expected", async () => {
    const { asAna, settle } = await seed();
    const { passId } = await asAna.mutation(api.takeoffAgentPass.startPass, {
      takeoffExternalId: "proj-a",
    });
    expect((await view(asAna, passId)).expects).toBe("takeoffState");

    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: reading });
    // sent twice before the workflow decided: the second never reaches the queue
    await expect(
      asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: reading })
    ).rejects.toThrow("não espera o estado do takeoff");
    await settle();
    expect(await view(asAna, passId)).toMatchObject({ runs: 1, expects: "phaseReport" });
    // nor while a phase run is under way
    await expect(
      asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: reading })
    ).rejects.toThrow("não espera o estado do takeoff");

    const done = { passId, seq: 1, status: "completed" as const, unfinished: false, tools: [] };
    await asAna.mutation(api.takeoffAgentPass.reportPhase, done);
    expect((await view(asAna, passId)).expects).toBe("takeoffState");
    // a retry of the same report is not a second report: the next phase is not ended by it
    await asAna.mutation(api.takeoffAgentPass.reportPhase, done);
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: marking });
    await settle();
    let pass = await view(asAna, passId);
    expect(pass).toMatchObject({ status: "running", runs: 2, expects: "phaseReport" });
    expect(pass.instruction).toEqual({ seq: 2, kind: "run", phase: "marking", attempt: 1 });

    await asAna.mutation(api.takeoffAgentPass.reportPhase, { ...done, seq: 2 });
    await asAna.mutation(api.takeoffAgentPass.reportState, {
      passId,
      state: { kind: "approval" },
    });
    await settle();
    expect(await view(asAna, passId)).toMatchObject({
      status: "awaiting_approval",
      expects: "planApproval",
    });
    await expect(
      asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: marking })
    ).rejects.toThrow("espera a aprovação do plano");

    // the approval puts the pass back to running at once, so a second click approves nothing
    await asAna.mutation(api.takeoffAgentPass.approvePlan, { passId });
    expect(await view(asAna, passId)).toMatchObject({ status: "running", expects: "takeoffState" });
    await expect(asAna.mutation(api.takeoffAgentPass.approvePlan, { passId })).rejects.toThrow(
      "aguardando aprovação"
    );

    // the plan is reopened later and put to the user again: it waits for a new approval
    await asAna.mutation(api.takeoffAgentPass.reportState, {
      passId,
      state: { kind: "approval" },
    });
    await settle();
    pass = await view(asAna, passId);
    expect(pass).toMatchObject({ status: "awaiting_approval", expects: "planApproval" });
    expect(pass.instruction).toEqual({ seq: 4, kind: "approval" });
  });

  /** A pass taken up to the point where its plan waits for the user's answer. */
  async function passAwaitingPlan(asAna: Client, settle: () => Promise<void>) {
    const { passId } = await asAna.mutation(api.takeoffAgentPass.startPass, {
      takeoffExternalId: "proj-plan",
    });
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: planning });
    await settle();
    await asAna.mutation(api.takeoffAgentPass.reportPhase, {
      passId,
      seq: 1,
      status: "completed",
      unfinished: false,
      tools: ["request_plan_approval"],
    });
    await asAna.mutation(api.takeoffAgentPass.reportState, {
      passId,
      state: { kind: "approval" },
    });
    await settle();
    return passId;
  }

  test("takes a request for adjustments once, records no approval and plans again", async () => {
    const { t, asAna, asBia, settle } = await seed();
    const passId = await passAwaitingPlan(asAna, settle);
    expect(await view(asAna, passId)).toMatchObject({
      status: "awaiting_approval",
      expects: "planApproval",
      runs: 1,
      planRevisions: 0,
    });

    // only the pass's own user, and only with something to change
    await expect(
      asBia.mutation(api.takeoffAgentPass.requestPlanRevision, { passId, feedback: "x" })
    ).rejects.toThrow("não encontrada");
    await expect(
      asAna.mutation(api.takeoffAgentPass.requestPlanRevision, { passId, feedback: "   " })
    ).rejects.toThrow("Descreva o que precisa mudar");

    await asAna.mutation(api.takeoffAgentPass.requestPlanRevision, {
      passId,
      feedback: `  A escala da prancha 2 é 1:75. ${"x".repeat(5000)}`,
    });
    // the same transaction puts the pass back to running: a second click asks for nothing
    let pass = await view(asAna, passId);
    expect(pass).toMatchObject({
      status: "running",
      expects: "takeoffState",
      planRevisions: 1,
      approvedAt: null,
    });
    await expect(
      asAna.mutation(api.takeoffAgentPass.requestPlanRevision, { passId, feedback: "de novo" })
    ).rejects.toThrow("aguardando aprovação");
    // nor is the plan that was sent back approved afterwards
    await expect(asAna.mutation(api.takeoffAgentPass.approvePlan, { passId })).rejects.toThrow(
      "aguardando aprovação"
    );

    const stored = await t.run((ctx) => ctx.db.get("takeoffAgentPasses", passId));
    expect(stored?.approvedAt).toBeUndefined();
    expect(stored?.approvedByUserId).toBeUndefined();
    expect(stored?.approvedPlan).toBeUndefined();
    expect(stored?.planRevisionFeedback).toHaveLength(2000);
    expect(stored?.planRevisionFeedback?.startsWith("A escala da prancha 2 é 1:75.")).toBe(true);
    expect(stored?.planRevisionAt).toBeTypeOf("number");

    // the same pass goes on: the editor reports the planning phase again, and it runs
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: planning });
    await settle();
    pass = await view(asAna, passId);
    expect(pass).toMatchObject({ status: "running", phase: "planning", runs: 2 });
    // the run the user asked for does not count against the phase's own attempts
    expect(pass.instruction).toEqual({ seq: 3, kind: "run", phase: "planning", attempt: 1 });

    await asAna.mutation(api.takeoffAgentPass.reportPhase, {
      passId,
      seq: 3,
      status: "completed",
      unfinished: false,
      tools: ["request_plan_approval"],
    });
    await asAna.mutation(api.takeoffAgentPass.reportState, {
      passId,
      state: { kind: "approval" },
    });
    await settle();
    expect(await view(asAna, passId)).toMatchObject({
      status: "awaiting_approval",
      expects: "planApproval",
      approvedAt: null,
    });

    // the new plan is approved, with what it held kept on the pass
    await asAna.mutation(api.takeoffAgentPass.approvePlan, {
      passId,
      plan: {
        summary: `Escala 1:75 nas duas pranchas. ${"y".repeat(7000)}`,
        locations: 4,
        disciplines: 2,
        inventory: 12.7,
        notes: -3,
      },
    });
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: marking });
    await settle();
    pass = await view(asAna, passId);
    expect(pass).toMatchObject({ status: "running", phase: "marking", planRevisions: 1 });
    expect(pass.approvedAt).not.toBeNull();
    const approved = await t.run((ctx) => ctx.db.get("takeoffAgentPasses", passId));
    expect(approved?.approvedPlan).toMatchObject({
      locations: 4,
      disciplines: 2,
      inventory: 12,
      notes: 0,
    });
    expect(approved?.approvedPlan?.summary).toHaveLength(6000);
    expect(approved?.approvedByUserId).toBeDefined();
  });

  test("bounds the plans sent back by the runs of the pass, not by the phase's attempts", async () => {
    const { asAna, settle } = await seed();
    const passId = await passAwaitingPlan(asAna, settle);
    // each plan sent back is one more planning run. The first ones add the planning's runs to
    // the pass's total, so they cost the marking and the check nothing; the total still stops it
    const total = takeoffPassMaxRuns(1, TAKEOFF_PASS_MAX_PLAN_REVISIONS);
    expect(total).toBe(
      TAKEOFF_PASS_MAX_RUNS + TAKEOFF_PASS_MAX_PLAN_REVISIONS * takeoffPassPhase("planning").maxAttempts
    );
    for (let run = 2; run <= total; run++) {
      await asAna.mutation(api.takeoffAgentPass.requestPlanRevision, {
        passId,
        feedback: `Ajuste ${run}`,
      });
      await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: planning });
      await settle();
      const { instruction } = await view(asAna, passId);
      expect(instruction).toMatchObject({ kind: "run", phase: "planning", attempt: 1 });
      await asAna.mutation(api.takeoffAgentPass.reportPhase, {
        passId,
        seq: instruction?.seq ?? -1,
        status: "completed",
        unfinished: false,
        tools: ["request_plan_approval"],
      });
      await asAna.mutation(api.takeoffAgentPass.reportState, {
        passId,
        state: { kind: "approval" },
      });
      await settle();
    }
    expect(await view(asAna, passId)).toMatchObject({
      status: "awaiting_approval",
      runs: total,
      planRevisions: total - 1,
    });
    await asAna.mutation(api.takeoffAgentPass.requestPlanRevision, { passId, feedback: "Mais um" });
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: planning });
    await settle();
    expect(await view(asAna, passId)).toMatchObject({ status: "stuck", phase: "planning" });
  });

  test("shows the approved plan with the run it belongs to", async () => {
    const { asAna, asAdmin, settle } = await seed();
    const passId = await passAwaitingPlan(asAna, settle);
    const run = await asAna.mutation(api.takeoffAgent.startRun, {
      takeoffExternalId: "proj-plan",
      passId,
      passPhase: "planning",
    });
    const loose = await asAna.mutation(api.takeoffAgent.startRun, {
      takeoffExternalId: "proj-plan",
    });
    const now = Date.now();
    expect(
      (await asAdmin.query(api.takeoffAgent.getRunDetail, { runId: run.runId, now })).passPlan
    ).toEqual({
      approvedAt: null,
      approvedPlan: null,
      revisions: 0,
      lastRevisionFeedback: null,
      lastRevisionAt: null,
    });
    // a run outside a pass has no plan to show
    expect(
      (await asAdmin.query(api.takeoffAgent.getRunDetail, { runId: loose.runId, now })).passPlan
    ).toBeNull();

    await asAna.mutation(api.takeoffAgentPass.requestPlanRevision, {
      passId,
      feedback: "Falta o térreo",
    });
    await asAna.mutation(api.takeoffAgentPass.reportState, {
      passId,
      state: { kind: "approval" },
    });
    await settle();
    const plan = { summary: "Plano", locations: 3, disciplines: 1, inventory: 8, notes: 2 };
    await asAna.mutation(api.takeoffAgentPass.approvePlan, { passId, plan });
    const detail = await asAdmin.query(api.takeoffAgent.getRunDetail, { runId: run.runId, now });
    expect(detail.passPlan).toMatchObject({
      approvedPlan: plan,
      revisions: 1,
      lastRevisionFeedback: "Falta o térreo",
    });
    expect(detail.passPlan?.approvedAt).not.toBeNull();
  });

  test("keeps one pass per takeoff and user, and resumes the one under way", async () => {
    const { asAna, asBia, settle } = await seed();
    const first = await asAna.mutation(api.takeoffAgentPass.startPass, {
      takeoffExternalId: "proj-a",
    });
    await asAna.mutation(api.takeoffAgentPass.reportState, { passId: first.passId, state: reading });
    await settle();
    expect(
      await asAna.query(api.takeoffAgentPass.active, { takeoffExternalId: "proj-a" })
    ).toMatchObject({ id: first.passId, status: "running" });
    // another user's pass on the same takeoff is not this user's to resume
    expect(await asBia.query(api.takeoffAgentPass.active, { takeoffExternalId: "proj-a" })).toBeNull();

    const second = await asAna.mutation(api.takeoffAgentPass.startPass, {
      takeoffExternalId: "proj-a",
    });
    await settle();
    expect(await view(asAna, first.passId)).toMatchObject({ status: "canceled" });
    expect(
      await asAna.query(api.takeoffAgentPass.active, { takeoffExternalId: "proj-a" })
    ).toMatchObject({ id: second.passId });

    await asAna.mutation(api.takeoffAgentPass.cancelPass, { passId: second.passId });
    await settle();
    expect(await view(asAna, second.passId)).toMatchObject({ status: "canceled" });
    expect(await asAna.query(api.takeoffAgentPass.active, { takeoffExternalId: "proj-a" })).toBeNull();
  });

  test("is only the user's own, and only for who may use the agent", async () => {
    const { asAna, asBia, asDenied, settle } = await seed();
    await expect(asDenied.mutation(api.takeoffAgentPass.startPass, {})).rejects.toThrow(
      "takeoff.agente"
    );
    const { passId } = await asAna.mutation(api.takeoffAgentPass.startPass, {
      takeoffExternalId: "proj-a",
    });
    await settle();
    await expect(asBia.query(api.takeoffAgentPass.get, { passId })).rejects.toThrow(
      "não encontrada"
    );
    await expect(
      asBia.mutation(api.takeoffAgentPass.reportState, { passId, state: reading })
    ).rejects.toThrow("não encontrada");
    await expect(asBia.mutation(api.takeoffAgentPass.approvePlan, { passId })).rejects.toThrow(
      "não encontrada"
    );
    // a phase run cannot be filed under someone else's pass
    await expect(
      asBia.mutation(api.takeoffAgent.startRun, { passId, passPhase: "reading" })
    ).rejects.toThrow("não encontrada");
    // nothing waits for approval yet
    await expect(asAna.mutation(api.takeoffAgentPass.approvePlan, { passId })).rejects.toThrow(
      "aguardando aprovação"
    );
  });
});
