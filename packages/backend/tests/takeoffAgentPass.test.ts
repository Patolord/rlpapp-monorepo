import workflowTest from "@convex-dev/workflow/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_TAKEOFF_AGENT_SETTINGS } from "@rlpapp/shared/takeoff/agentModels";
import {
  decideTakeoffPassStep,
  TAKEOFF_PASS_MAX_RUNS,
  takeoffPassPhase,
  type TakeoffPassState,
} from "@rlpapp/shared/takeoff/agentPass";
import { api } from "../convex/_generated/api";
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
    return { t, asAna, asBia, asDenied, settle };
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
