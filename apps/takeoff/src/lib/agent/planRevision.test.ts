import { describe, expect, it } from "vitest";
import { passPhase } from "./pass/phases";
import {
  localPassDriver,
  type PhaseRun,
  type PhaseTurn,
  phaseKickoff,
  runPass,
} from "./pass/runner";
import { type FakeApp, fakeApp } from "./testContext";
import { AGENT_TOOLS } from "./tools";
import {
  approvePlan,
  MAX_PLAN_FEEDBACK,
  passStep,
  planGateError,
  requestPlanRevision,
  workflowPhase,
  workflowStatus,
} from "./workflow";

async function call(app: FakeApp, name: string, args: Record<string, unknown> = {}) {
  const tool = AGENT_TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  const result = await tool.run(args, app.ctx);
  const text = result.content.find((c) => c.type === "text");
  return text && text.type === "text" ? JSON.parse(text.text) : null;
}

const square = (x: number, y: number, side: number) => [
  { x, y },
  { x: x + side, y },
  { x: x + side, y: y + side },
  { x, y: y + side },
];

/** A pass with its plan put to the user: one grille, asked for twice. */
async function planAwaiting(app: FakeApp, summary = "Escala 1:50, 1 local, 1 linha.") {
  const added = await call(app, "update_inventory", {
    entries: [{ source: "Quadro: grelha 400x400 (x2)", quantity: 2 }],
  });
  app.ctx.seen.record("d1", 0, { x: 0, y: 0, w: 1000, h: 800 }, 2);
  await call(app, "write_handoff", { phase: "reading", text: "Carimbo: escala 1:50." });
  await call(app, "set_scale", { ratio: 50 });
  await call(app, "create_location", { name: "Sala", polygon: square(0, 0, 200) });
  const item = await call(app, "create_item", {
    name: "Grelha 400x400",
    kind: "count",
    discipline: "Exaustão",
    why_not_catalog: "teste",
  });
  await call(app, "update_inventory", {
    entries: [{ id: added.entries[0].id, item_id: item.item_id }],
  });
  await call(app, "request_plan_approval", { summary });
  return { itemId: item.item_id as string };
}

/** What a person does in the card: send the plan back with what to change. */
const sendBack = (app: FakeApp, feedback: string, now = 5) =>
  app.ctx.commit((p) => requestPlanRevision(p, feedback, now));

describe("sending the plan back with adjustments", () => {
  it("reopens the plan with what the user asked, and records no approval", async () => {
    const app = fakeApp({ reviewPlan: true });
    const { itemId } = await planAwaiting(app);
    expect(passStep(app.project())).toEqual({ kind: "approval" });

    sendBack(app, "  A escala da prancha é 1:75.  ");
    const workflow = app.project().aiWorkflow;
    // the plan no longer waits, and nothing says it was approved
    expect(workflow?.checkpoint).toBeUndefined();
    expect(workflow?.planRevision).toEqual({
      feedback: "A escala da prancha é 1:75.",
      requestedAt: 5,
      summary: "Escala 1:50, 1 local, 1 linha.",
    });
    // what the pass had done stays: only the plan is open again
    expect(workflow?.inventory).toHaveLength(1);
    expect(workflow?.handoffs?.reading).toBe("Carimbo: escala 1:50.");

    expect(workflowPhase(app.project())).toBe("planning");
    expect(workflowStatus(app.project())).toMatchObject({
      phase: "planning",
      awaitingApproval: false,
      revisionRequested: true,
    });
    const step = passStep(app.project());
    expect(step).toMatchObject({ kind: "phase", phase: "planning" });
    if (step.kind !== "phase") throw new Error("not a phase");
    expect(step.missing.join(" ")).toContain("sent the plan back with adjustments");
    // the gate holds: a plan sent back is not an approved one
    expect(planGateError(app.project())).not.toBeNull();
    await expect(
      call(app, "add_markings", { item_id: itemId, points: [{ x: 10, y: 10 }] }),
    ).rejects.toThrow("no approved plan");
  });

  it("changes nothing when no plan waits or nothing was asked", async () => {
    const app = fakeApp();
    const none = app.project();
    expect(requestPlanRevision(none, "Falta o térreo", 1)).toBe(none);

    await planAwaiting(app);
    const waiting = app.project();
    expect(requestPlanRevision(waiting, "   ", 1)).toBe(waiting);

    app.ctx.commit((p) => approvePlan(p, 1));
    const approved = app.project();
    // an approved plan is not sent back: the approval stands
    expect(requestPlanRevision(approved, "Falta o térreo", 2)).toBe(approved);
    expect(approved.aiWorkflow?.checkpoint?.status).toBe("approved");
  });

  it("keeps the feedback within its limit", async () => {
    const app = fakeApp({ reviewPlan: true });
    await planAwaiting(app);
    sendBack(app, "x".repeat(MAX_PLAN_FEEDBACK + 500));
    expect(app.project().aiWorkflow?.planRevision?.feedback).toHaveLength(MAX_PLAN_FEEDBACK);
  });

  it("stays in planning for a pass whose reading left no note", () => {
    // a pass begun in the chat: its plan was what showed the reading was done
    const app = fakeApp({
      project: {
        aiWorkflow: {
          inventory: [{ id: "e1", source: "Quadro: VE-01", note: "outra prancha" }],
          checkpoint: { status: "requested", summary: "Plano", requestedAt: 1 },
        },
      },
    });
    sendBack(app, "Falta o térreo");
    expect(workflowPhase(app.project())).toBe("planning");
    expect(passStep(app.project())).toMatchObject({ kind: "phase", phase: "planning" });
  });

  it("hands the feedback to the planning phase in get_workflow, until a new plan is put up", async () => {
    const app = fakeApp({ reviewPlan: true });
    await planAwaiting(app);
    expect((await call(app, "get_workflow")).plan_revision).toBeUndefined();

    sendBack(app, "A escala da prancha é 1:75.");
    const state = await call(app, "get_workflow");
    expect(state).toMatchObject({
      phase: "planning",
      awaiting_approval: false,
      quantities_allowed: false,
      plan_revision: {
        feedback: "A escala da prancha é 1:75.",
        previous_summary: "Escala 1:50, 1 local, 1 linha.",
      },
    });
    expect(state.plan).toBeUndefined();
    expect(state.next).toContain("sent the plan back with adjustments");

    // the new plan answers the feedback: it leaves the takeoff with it
    await call(app, "set_scale", { ratio: 75 });
    await call(app, "request_plan_approval", { summary: "Escala 1:75, 1 local, 1 linha." });
    expect(app.project().aiWorkflow?.planRevision).toBeUndefined();
    const again = await call(app, "get_workflow");
    expect(again.plan_revision).toBeUndefined();
    expect(again).toMatchObject({
      awaiting_approval: true,
      plan: { status: "requested", summary: "Escala 1:75, 1 local, 1 linha." },
    });
    expect(workflowStatus(app.project())?.revisionRequested).toBe(false);
  });

  it("starting the pass over drops the feedback with the plan", async () => {
    const app = fakeApp();
    await planAwaiting(app);
    sendBack(app, "Falta o térreo");
    await call(app, "update_inventory", { restart: true });
    expect(app.project().aiWorkflow).toEqual({ inventory: [] });
  });

  it("quotes the feedback in the message that opens the planning phase, and only there", async () => {
    const app = fakeApp({ reviewPlan: true });
    await planAwaiting(app);
    const before = phaseKickoff(passPhase("planning"), 1, [], app.project());
    expect(before).not.toContain("pediu estes ajustes");

    sendBack(app, "A escala da prancha é 1:75.\nFalta o térreo.");
    const kickoff = phaseKickoff(passPhase("planning"), 1, ["no plan"], app.project());
    expect(kickoff).toContain("Plano (planning)");
    expect(kickoff).toContain(
      'O usuário não aprovou o plano e pediu estes ajustes:\n"""\nA escala da prancha é 1:75.\nFalta o térreo.\n"""',
    );
    expect(kickoff).toContain("Plano que ele recebeu:\nEscala 1:50, 1 local, 1 linha.");
    expect(kickoff).toContain("request_plan_approval");
    // nothing here was approved
    expect(kickoff).not.toContain("Plano aprovado pelo usuário");
    expect(phaseKickoff(passPhase("reading"), 1, [], app.project())).not.toContain(
      "pediu estes ajustes",
    );
  });

  it("runs the planning phase of the pass again, and waits for the new plan's approval", async () => {
    const app = fakeApp({ reviewPlan: true, origin: "builtin" });
    await planAwaiting(app);
    const ran: { phase: string; kickoff: string }[] = [];
    const runPhase = async ({ phase, kickoff }: PhaseRun): Promise<PhaseTurn> => {
      ran.push({ phase: phase.id, kickoff });
      if (phase.id !== "planning") return { status: "completed", tools: [] };
      await call(app, "set_scale", { ratio: 75 });
      await call(app, "request_plan_approval", { summary: "Escala 1:75." });
      return { status: "completed", tools: ["set_scale", "request_plan_approval"] };
    };
    const pass = () =>
      runPass({
        project: app.project,
        runPhase,
        driver: localPassDriver(),
      });

    expect(await pass()).toEqual({ status: "awaiting_approval" });
    expect(ran).toHaveLength(0);

    sendBack(app, "A escala da prancha é 1:75.");
    expect(await pass()).toEqual({ status: "awaiting_approval" });
    expect(ran.map((r) => r.phase)).toEqual(["planning"]);
    expect(ran[0].kickoff).toContain("A escala da prancha é 1:75.");
    const checkpoint = app.project().aiWorkflow?.checkpoint;
    expect(checkpoint).toMatchObject({
      status: "requested",
      summary: "Escala 1:75.",
      requestedBy: "builtin",
    });
    expect(checkpoint?.approvedAt).toBeUndefined();
  });
});
