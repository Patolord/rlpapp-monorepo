import { describe, expect, it } from "vitest";
import { AGENT_INSTRUCTIONS, buildPhaseSystemPrompt, phaseSteps } from "../instructions";
import { type FakeApp, fakeApp } from "../testContext";
import { AGENT_TOOLS } from "../tools";
import { approvePlan, PLAN_GATED_TOOLS, passStep, type WorkflowPhase } from "../workflow";
import { PASS_PHASES, type PassPhase } from "./phases";
import { localPassDriver, type PhaseRun, type PhaseTurn, runPass, stuckSummary } from "./runner";

/** Call a tool as a phase of the pass would: only the tools that phase is offered exist. */
async function callIn(
  phase: PassPhase,
  app: FakeApp,
  name: string,
  args: Record<string, unknown> = {},
) {
  if (!phase.tools.includes(name)) throw new Error(`${name} is not offered in ${phase.id}`);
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

/** The whole page in a picture sharp enough to read, as view_page records it. */
const readThePage = (app: FakeApp) =>
  app.ctx.seen.record("d1", 0, { x: 0, y: 0, w: 1000, h: 800 }, 2);

/** What a model that does each phase's work would do, phase by phase. */
function diligentAgent(app: FakeApp) {
  const ran: { phase: WorkflowPhase; attempt: number; kickoff: string }[] = [];
  const runPhase = async ({ phase, attempt, kickoff }: PhaseRun): Promise<PhaseTurn> => {
    ran.push({ phase: phase.id, attempt, kickoff });
    const tools: string[] = [];
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const data = await callIn(phase, app, name, args);
      tools.push(name);
      return data;
    };
    if (phase.id === "reading") {
      await call("update_inventory", {
        entries: [{ source: "Quadro: grelha 400x400 (x2)", quantity: 2 }],
      });
      readThePage(app);
      await call("write_handoff", { phase: "reading", text: "Carimbo: escala 1:50." });
    } else if (phase.id === "planning") {
      const entry = app.project().aiWorkflow?.inventory[0].id;
      await call("set_scale", { ratio: 50 });
      await call("create_location", { name: "Sala", polygon: square(0, 0, 200) });
      const item = await call("create_item", {
        name: "Grelha 400x400",
        kind: "count",
        discipline: "Exaustão",
        why_not_catalog: "teste",
      });
      await call("update_inventory", { entries: [{ id: entry, item_id: item.item_id }] });
      await call("request_plan_approval", { summary: "Escala 1:50, 1 local, 1 linha." });
    } else if (phase.id === "marking") {
      const itemId = app.project().items[0].id;
      await call("add_markings", {
        item_id: itemId,
        points: [
          { x: 10, y: 10 },
          { x: 50, y: 50 },
        ],
      });
    } else {
      await call("review_takeoff");
      await call("finish_check", { report: "Duas grelhas na Sala, conferidas na planta." });
    }
    return { status: "completed", tools };
  };
  return { ran, runPhase };
}

const deps = (app: FakeApp, runPhase: (run: PhaseRun) => Promise<PhaseTurn>) => ({
  project: app.project,
  runPhase,
  // no backend pass here: the same rule the backend's workflow applies, run locally
  driver: localPassDriver(),
});

describe("the pass as data", () => {
  it("offers each phase only tools that exist, and no quantity tool before the plan", () => {
    const names = new Set(AGENT_TOOLS.map((t) => t.name));
    for (const phase of PASS_PHASES) {
      for (const tool of phase.tools) expect(names.has(tool), `${phase.id}: ${tool}`).toBe(true);
      expect(new Set(phase.tools).size).toBe(phase.tools.length);
    }
    const before = PASS_PHASES.filter((p) => p.id === "reading" || p.id === "planning");
    for (const phase of before) {
      for (const gated of PLAN_GATED_TOOLS) expect(phase.tools).not.toContain(gated);
    }
    // reading only reads: nothing that draws on the takeoff
    const reading = PASS_PHASES[0];
    for (const tool of ["set_scale", "create_location", "create_item", "request_plan_approval"]) {
      expect(reading.tools).not.toContain(tool);
    }
    expect(PASS_PHASES.map((p) => p.id)).toEqual(["reading", "planning", "marking", "checking"]);
  });

  it("offers each phase every tool its own steps tell it to use", () => {
    // a step that names a tool the phase does not have sends the model after something that
    // is not there. The plan step names the quantity tools only to say they are refused.
    for (const phase of PASS_PHASES) {
      const steps = phaseSteps(phase.id);
      const named = AGENT_TOOLS.map((t) => t.name).filter((name) =>
        new RegExp(`\b${name}\b`).test(steps),
      );
      const missing = named.filter(
        (name) =>
          !phase.tools.includes(name) &&
          !(phase.id === "planning" && PLAN_GATED_TOOLS.includes(name)),
      );
      expect(missing, `${phase.id} is told to use tools it is not offered`).toEqual([]);
    }
    // what the final review points at can be fixed in the phase that runs it
    const checking = PASS_PHASES[3];
    for (const tool of [
      "update_item",
      "update_location",
      "update_system",
      "set_scale",
      "set_duct_settings",
      "set_vrf_settings",
    ]) {
      expect(checking.tools).toContain(tool);
    }
  });

  it("offers the closing of the pass to the check and to no other phase", () => {
    for (const phase of PASS_PHASES) {
      expect(phase.tools.includes("finish_check"), phase.id).toBe(phase.id === "checking");
    }
    // the check is told to end there, and is framed as an audit of someone else's pass
    const checking = buildPhaseSystemPrompt("checking");
    expect(phaseSteps("checking")).toContain("close the pass with finish_check");
    expect(checking).toContain("You are the second engineer");
    expect(checking).toContain("It ends when finish_check is accepted");
    expect(checking).not.toContain("You are doing the first pass");
    expect(checking).not.toContain("trust them over anything you assume");
    expect(buildPhaseSystemPrompt("marking")).toContain("You are doing the first pass");
    expect(buildPhaseSystemPrompt("marking")).not.toContain("finish_check");
  });

  it("gives each phase its own steps of the method and none of the others", () => {
    const reading = buildPhaseSystemPrompt("reading");
    expect(reading).toContain("read all of it zoomed in");
    expect(reading).not.toContain("Counts. Zoom on one clean instance");
    expect(reading).not.toContain("Plan approval.");
    const marking = buildPhaseSystemPrompt("marking");
    expect(marking).toContain("Counts. Zoom on one clean instance");
    expect(marking).toContain("1. Counts.");
    expect(marking).not.toContain("read all of it zoomed in");
    expect(buildPhaseSystemPrompt("checking", "Sem dutos flexíveis.")).toContain(
      "Instruções adicionais da empresa:\nSem dutos flexíveis.",
    );
    // an agent walking the pass by itself still gets the whole order of work
    expect(AGENT_INSTRUCTIONS).toContain("1. get_memory");
    expect(AGENT_INSTRUCTIONS).toContain("2. Documents.");
    expect(AGENT_INSTRUCTIONS).toContain("8. Plan approval.");
    // and ends the pass the same way a pass the app drives does
    expect(AGENT_INSTRUCTIONS).toContain("11. Audit.");
    expect(AGENT_INSTRUCTIONS).toContain("12. Closing.");
    expect(AGENT_INSTRUCTIONS).toContain("A pass is over only when finish_check is accepted");
  });
});

describe("running a pass", () => {
  it("runs from the reading to the check without stopping: the app approves the plan", async () => {
    const app = fakeApp();
    const agent = diligentAgent(app);
    expect(await runPass(deps(app, agent.runPhase))).toEqual({ status: "done" });
    expect(agent.ran.map((r) => r.phase)).toEqual(["reading", "planning", "marking", "checking"]);
    expect(app.project().aiWorkflow?.checkpoint).toMatchObject({ status: "approved", auto: true });
    expect(agent.ran[2].kickoff).toContain("Plano da passada:\nEscala 1:50");
    expect(agent.ran[2].kickoff).not.toContain("aprovado pelo usuário");
  });

  it("stops for the approval when the user chose to approve the plan, and finishes after it", async () => {
    const app = fakeApp({ reviewPlan: true });
    const agent = diligentAgent(app);
    expect(await runPass(deps(app, agent.runPhase))).toEqual({ status: "awaiting_approval" });
    expect(agent.ran.map((r) => r.phase)).toEqual(["reading", "planning"]);
    expect(agent.ran[0].kickoff).toContain("Leitura (reading)");
    expect(agent.ran[0].kickoff).toContain("The inventory is empty");
    expect(app.project().measurements).toHaveLength(0);

    // nothing runs while the plan waits: the next step is the user's
    expect(await runPass(deps(app, agent.runPhase))).toEqual({ status: "awaiting_approval" });
    expect(agent.ran).toHaveLength(2);

    app.ctx.commit((p) => approvePlan(p, 1));
    expect(await runPass(deps(app, agent.runPhase))).toEqual({ status: "done" });
    expect(agent.ran.map((r) => r.phase)).toEqual(["reading", "planning", "marking", "checking"]);
    expect(agent.ran[2].kickoff).toContain("Plano aprovado pelo usuário:\nEscala 1:50");
    expect(agent.ran[2].kickoff).toContain("asks for 2");
    expect(app.project().measurements).toHaveLength(2);
    expect(agent.ran[3].kickoff).toContain("close the pass with finish_check");
    expect(app.project().aiWorkflow?.finishedAt).toEqual(expect.any(Number));
    expect(app.project().aiWorkflow?.closing).toEqual({
      report: "Duas grelhas na Sala, conferidas na planta.",
      justified: [],
    });
    expect(passStep(app.project())).toEqual({ kind: "done" });
  });

  it("goes on from where the takeoff stands, whatever was said before", async () => {
    const app = fakeApp({ autoApprovePlan: true });
    const agent = diligentAgent(app);
    // with no one to ask, the plan approves itself and the pass runs through
    expect(await runPass(deps(app, agent.runPhase))).toEqual({ status: "done" });
    expect(agent.ran.map((r) => r.phase)).toEqual(["reading", "planning", "marking", "checking"]);
    // run again, it has nothing to do
    expect(await runPass(deps(app, agent.runPhase))).toEqual({ status: "done" });
    expect(agent.ran).toHaveLength(4);
  });

  it("runs a phase again while its exit does not hold, then stops as stuck", async () => {
    const app = fakeApp();
    const ran: number[] = [];
    const idle = async ({ attempt }: PhaseRun): Promise<PhaseTurn> => {
      ran.push(attempt);
      return { status: "completed", tools: [] };
    };
    const outcome = await runPass(deps(app, idle));
    expect(ran).toEqual([1, 2, 3, 4]);
    expect(outcome).toMatchObject({ status: "stuck", phase: "reading" });
    if (outcome.status !== "stuck") throw new Error("not stuck");
    expect(outcome.missing.join(" ")).toContain("The inventory is empty");
    expect(outcome.missing.join(" ")).toContain("write_handoff");
  });

  it("stops where a run was interrupted or could not start", async () => {
    const app = fakeApp();
    const aborted = async (): Promise<PhaseTurn> => ({ status: "aborted", tools: [] });
    expect(await runPass(deps(app, aborted))).toEqual({
      status: "stopped",
      phase: "reading",
      reason: "aborted",
    });
  });

  it("finishes only through finish_check, whatever the check says it ran", async () => {
    const app = fakeApp({ autoApprovePlan: true });
    const agent = diligentAgent(app);
    const checks: number[] = [];
    // a check that ran the review and stopped with a report, but never closed: what the runner
    // used to take for a finished pass. The tool list it reports proves nothing.
    const lazyCheck = async (run: PhaseRun): Promise<PhaseTurn> => {
      if (run.phase.id !== "checking") return agent.runPhase(run);
      checks.push(run.attempt);
      await callIn(run.phase, app, "review_takeoff");
      return { status: "completed", tools: ["review_takeoff", "finish_check"] };
    };
    const outcome = await runPass(deps(app, lazyCheck));
    expect(checks).toEqual([1, 2]);
    expect(outcome).toMatchObject({ status: "stuck", phase: "checking" });
    if (outcome.status !== "stuck") throw new Error("not stuck");
    expect(outcome.missing.join(" ")).toContain("finish_check");
    expect(app.project().aiWorkflow?.finishedAt).toBeUndefined();
  });

  it("runs the check again when its closing was refused, and ends when it is taken", async () => {
    const app = fakeApp({ autoApprovePlan: true });
    const agent = diligentAgent(app);
    const refusals: string[] = [];
    const audit = async (run: PhaseRun): Promise<PhaseTurn> => {
      if (run.phase.id !== "checking") return agent.runPhase(run);
      if (run.attempt === 1) {
        // the audit moves a grille out of the room and tries to close without a word on it
        app.ctx.commit((p) => ({
          ...p,
          measurements: p.measurements.map((m, i) =>
            i === 0 ? { ...m, points: [{ x: 600, y: 600 }] } : m,
          ),
        }));
        try {
          await callIn(run.phase, app, "finish_check", { report: "Relatório." });
        } catch (e) {
          refusals.push(e instanceof Error ? e.message : String(e));
        }
        return { status: "completed", tools: [] };
      }
      const [gap] = (await callIn(run.phase, app, "review_takeoff")).gaps;
      await callIn(run.phase, app, "finish_check", {
        report: "Relatório.",
        justifications: [{ gap: gap.key, reason: "Grelha na fachada, fora de qualquer ambiente." }],
      });
      return { status: "completed", tools: ["review_takeoff", "finish_check"] };
    };
    expect(await runPass(deps(app, audit))).toEqual({ status: "done" });
    expect(refusals).toEqual([expect.stringContaining("Still open (1)")]);
    expect(app.project().aiWorkflow?.closing?.justified).toEqual([
      expect.objectContaining({
        kind: "outside_locations",
        reason: "Grelha na fachada, fora de qualquer ambiente.",
      }),
    ]);
  });

  it("sends the pass back to marking when the check leaves a gap in the inventory", async () => {
    const app = fakeApp({ autoApprovePlan: true });
    const agent = diligentAgent(app);
    let undone = false;
    const clumsyCheck = async (run: PhaseRun): Promise<PhaseTurn> => {
      if (run.phase.id !== "checking" || undone) return agent.runPhase(run);
      // the check takes back a marking it found wrong: the sheet asks for two again
      undone = true;
      app.ctx.commit((p) => ({ ...p, measurements: p.measurements.slice(1) }));
      return { status: "completed", tools: ["review_takeoff"] };
    };
    expect(await runPass(deps(app, clumsyCheck))).toEqual({ status: "done" });
    expect(agent.ran.map((r) => r.phase)).toEqual([
      "reading",
      "planning",
      "marking",
      "marking",
      "checking",
    ]);
    expect(agent.ran[3].attempt).toBe(2);
  });
});

/**
 * A takeoff of two disciplines: grilles under Exaustão, a diffuser under Infra AC. In the
 * marking the agent does the work of the unit it is told, unless `marks` says not this time.
 */
function twoDisciplineAgent(
  app: FakeApp,
  marks: (unit: string, attempt: number) => boolean = () => true,
) {
  const ran: { phase: WorkflowPhase; unit?: string; attempt: number; kickoff: string }[] = [];
  const runPhase = async ({ phase, unit, attempt, kickoff }: PhaseRun): Promise<PhaseTurn> => {
    ran.push({ phase: phase.id, ...(unit ? { unit: unit.label } : {}), attempt, kickoff });
    const call = (name: string, args: Record<string, unknown> = {}) =>
      callIn(phase, app, name, args);
    if (phase.id === "reading") {
      await call("update_inventory", {
        entries: [
          { source: "Quadro: grelha 400x400 (x2)", quantity: 2 },
          { source: "Quadro: difusor 300x300", quantity: 1 },
        ],
      });
      readThePage(app);
      await call("write_handoff", { phase: "reading", text: "Carimbo: escala 1:50." });
    } else if (phase.id === "planning") {
      const [grilles, diffuser] = app.project().aiWorkflow?.inventory ?? [];
      await call("set_scale", { ratio: 50 });
      await call("create_location", { name: "Sala", polygon: square(0, 0, 200) });
      const grille = await call("create_item", {
        name: "Grelha 400x400",
        kind: "count",
        discipline: "Exaustão",
        why_not_catalog: "teste",
      });
      const diff = await call("create_item", {
        name: "Difusor 300x300",
        kind: "count",
        discipline: "Infra AC",
        why_not_catalog: "teste",
      });
      await call("update_inventory", {
        entries: [
          { id: grilles.id, item_id: grille.item_id },
          { id: diffuser.id, item_id: diff.item_id },
        ],
      });
      await call("request_plan_approval", { summary: "Escala 1:50, 1 local, 2 disciplinas." });
    } else if (phase.id === "marking") {
      if (!unit) throw new Error("a run of the marking with no unit");
      if (!marks(unit.label, attempt)) return { status: "completed", tools: [] };
      // only the lines of the unit this conversation was given
      const item = app.project().items.find((i) => i.system === unit.label);
      if (!item) throw new Error(`no line under ${unit.label}`);
      const asked = unit.label === "Exaustão" ? 2 : 1;
      const have = app.project().measurements.filter((m) => m.itemId === item.id).length;
      const points = Array.from({ length: asked - have }, (_, i) => ({
        x: 20 + 30 * (have + i) + (unit.label === "Exaustão" ? 0 : 100),
        y: 20,
      }));
      if (points.length > 0) await call("add_markings", { item_id: item.id, points });
    } else {
      await call("review_takeoff");
      await call("finish_check", { report: "Grelhas e difusor conferidos na planta." });
    }
    return { status: "completed", tools: [] };
  };
  return { ran, runPhase };
}

const steps = (ran: { phase: WorkflowPhase; unit?: string; attempt: number }[]) =>
  ran.map((r) => `${r.phase}${r.unit ? `:${r.unit}` : ""}#${r.attempt}`);

describe("running the marking one unit at a time", () => {
  it("gives each discipline a conversation of its own, told which and what it has open", async () => {
    const app = fakeApp({ autoApprovePlan: true });
    const agent = twoDisciplineAgent(app);
    expect(await runPass(deps(app, agent.runPhase))).toEqual({ status: "done" });
    expect(steps(agent.ran)).toEqual([
      "reading#1",
      "planning#1",
      "marking:Exaustão#1",
      "marking:Infra AC#1",
      "checking#1",
    ]);
    const [, , exaust, infra, check] = agent.ran;
    expect(exaust.kickoff).toContain("Fase da passada: Marcação (marking).");
    expect(exaust.kickoff).toContain("Unidade de marcação desta conversa: Exaustão");
    expect(exaust.kickoff).toContain("(ainda em aberto: Infra AC)");
    expect(exaust.kickoff).toContain('"Quadro: grelha 400x400 (x2)"');
    expect(exaust.kickoff).toContain("Plano da passada:");
    // nothing of the other discipline: neither its entries nor what it lacks
    expect(exaust.kickoff).not.toContain("ifusor");
    expect(infra.kickoff).toContain("Unidade de marcação desta conversa: Infra AC");
    expect(infra.kickoff).toContain('"Quadro: difusor 300x300"');
    expect(infra.kickoff).toContain("Difusor 300x300: the sheet asks for 1");
    expect(infra.kickoff).not.toContain("relha");
    // the first unit is done by now: no other unit is left open
    expect(infra.kickoff).not.toContain("ainda em aberto:");
    expect(check.kickoff).not.toContain("Unidade de marcação");
    expect(app.project().measurements).toHaveLength(3);
  });

  it("runs a unit that did not get done again by itself, and not the ones that did", async () => {
    const app = fakeApp({ autoApprovePlan: true });
    // the Infra AC conversation stops twice with nothing marked
    const agent = twoDisciplineAgent(app, (unit, attempt) => unit !== "Infra AC" || attempt >= 3);
    expect(await runPass(deps(app, agent.runPhase))).toEqual({ status: "done" });
    expect(steps(agent.ran)).toEqual([
      "reading#1",
      "planning#1",
      "marking:Exaustão#1",
      "marking:Infra AC#1",
      "marking:Infra AC#2",
      "marking:Infra AC#3",
      "checking#1",
    ]);
    expect(agent.ran[4].kickoff).toContain("Esta é a 2ª rodada desta unidade");
    expect(agent.ran[4].kickoff).not.toContain("relha");
  });

  it("stops as stuck on the unit that used its runs, the others having cost it none", async () => {
    const app = fakeApp({ autoApprovePlan: true });
    // Exaustão takes three runs; Infra AC never marks: it still gets its own four
    const agent = twoDisciplineAgent(app, (unit, attempt) => unit === "Exaustão" && attempt >= 3);
    const outcome = await runPass(deps(app, agent.runPhase));
    expect(steps(agent.ran)).toEqual([
      "reading#1",
      "planning#1",
      "marking:Exaustão#1",
      "marking:Exaustão#2",
      "marking:Exaustão#3",
      "marking:Infra AC#1",
      "marking:Infra AC#2",
      "marking:Infra AC#3",
      "marking:Infra AC#4",
    ]);
    expect(outcome).toMatchObject({
      status: "stuck",
      phase: "marking",
      unit: { id: "d:infra ac", label: "Infra AC" },
    });
    if (outcome.status !== "stuck") throw new Error("not stuck");
    expect(outcome.missing).toHaveLength(1);
    expect(outcome.missing[0]).toContain("Difusor 300x300");
    expect(stuckSummary(outcome)).toContain(
      "A marcação de Infra AC não terminou depois de 4 rodadas. Falta: Difusor 300x300",
    );
    // what the first unit marked stays
    expect(app.project().measurements).toHaveLength(2);
  });

  it("runs again only the unit the check left with a gap, from the runs it already used", async () => {
    const app = fakeApp({ autoApprovePlan: true });
    const agent = twoDisciplineAgent(app);
    let undone = false;
    const clumsyCheck = async (run: PhaseRun): Promise<PhaseTurn> => {
      if (run.phase.id !== "checking" || undone) return agent.runPhase(run);
      // the check takes back the diffuser it found in the wrong place
      undone = true;
      const diffuser = app.project().items.find((i) => i.system === "Infra AC");
      app.ctx.commit((p) => ({
        ...p,
        measurements: p.measurements.filter((m) => m.itemId !== diffuser?.id),
      }));
      return { status: "completed", tools: ["review_takeoff"] };
    };
    expect(await runPass(deps(app, clumsyCheck))).toEqual({ status: "done" });
    expect(steps(agent.ran)).toEqual([
      "reading#1",
      "planning#1",
      "marking:Exaustão#1",
      "marking:Infra AC#1",
      "marking:Infra AC#2",
      "checking#2",
    ]);
  });

  it("names the stuck phase when it is not a unit that is stuck", () => {
    expect(stuckSummary({ status: "stuck", phase: "reading", missing: ["a", "b", "c", "d"] })).toBe(
      "A fase Leitura não terminou depois de 4 rodadas. Falta: a · b · c",
    );
  });
});

describe("closing the reading", () => {
  const reading = PASS_PHASES[0];
  const failure = async (app: FakeApp, args: Record<string, unknown>) => {
    try {
      await callIn(reading, app, "write_handoff", args);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
    throw new Error("write_handoff did not fail");
  };

  it("takes the handoff only once there is an inventory and every page was read", async () => {
    const app = fakeApp();
    const note = { phase: "reading", text: "Carimbo: 1:50." };
    expect(await failure(app, note)).toContain("inventory is empty");
    await callIn(reading, app, "update_inventory", { entries: [{ source: "Quadro: VE-01" }] });
    const unread = await failure(app, note);
    expect(unread).toContain("The reading is not finished");
    expect(unread).toContain("Page 1 of planta.pdf");
    expect(unread).toContain("Regions:");
    expect(passStep(app.project())).toMatchObject({ kind: "phase", phase: "reading" });

    readThePage(app);
    expect(await callIn(reading, app, "write_handoff", note)).toMatchObject({ saved: "reading" });
    expect(app.project().aiWorkflow?.handoffs).toEqual({ reading: "Carimbo: 1:50." });
    expect(passStep(app.project())).toMatchObject({ kind: "phase", phase: "planning" });
    expect((await callIn(reading, app, "get_workflow")).handoffs).toEqual({
      reading: "Carimbo: 1:50.",
    });
  });

  it("leaves a page out of the takeoff only with the reason, kept in the note", async () => {
    const app = fakeApp({
      doc: {
        sizes: [
          { w: 1000, h: 800 },
          { w: 1000, h: 800 },
        ],
      },
    });
    await callIn(reading, app, "update_inventory", { entries: [{ source: "Quadro: VE-01" }] });
    readThePage(app);
    const note = { phase: "reading", text: "Carimbo: 1:50." };
    expect(await failure(app, note)).toContain("Page 2 of planta.pdf");
    expect(await failure(app, { ...note, out_of_scope: [{ page: 2 }] })).toContain(
      'needs "reason"',
    );
    await callIn(reading, app, "write_handoff", {
      ...note,
      out_of_scope: [{ page: 2, reason: "folha de elétrica" }],
    });
    expect(app.project().aiWorkflow?.handoffs?.reading).toBe(
      "Carimbo: 1:50.\n\nPáginas fora do escopo:\n- planta.pdf, página 2: folha de elétrica",
    );
  });
});
