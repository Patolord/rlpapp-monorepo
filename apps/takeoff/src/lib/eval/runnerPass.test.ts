import {
  contextWindowForAgentModel,
  estimateAgentCallCostMicroUsd,
} from "@rlpapp/shared/takeoff/agentModels";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPhaseSystemPrompt } from "../agent/instructions";
import { PASS_PHASES } from "../agent/pass/phases";
import { type FakeApp, fakeApp } from "../agent/testContext";
import { compareTakeoffs } from "./compare";
import { fakeDevTab } from "./fakeDevTab";
import { passQuality } from "./phaseQuality";
import { formatReport } from "./report";
import { runEvalPass } from "./runner";
import { formatPassTranscript } from "./transcript";

type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type StreamPart = StreamResult["stream"] extends ReadableStream<infer P> ? P : never;
type Prompt = Parameters<MockLanguageModelV4["doStream"]>[0]["prompt"];

/** What the model does on one turn: say something and stop, or call tools. */
type Step = string | { name: string; input?: Record<string, unknown> }[];

/** Every turn costs the same, so a phase's share of the cost is its share of the turns. */
const USAGE = {
  inputTokens: { total: 1000, noCache: 400, cacheRead: 500, cacheWrite: 100 },
  outputTokens: { total: 50, text: 50, reasoning: 0 },
};
const costOf = (model: string, turns: number) =>
  turns *
  estimateAgentCallCostMicroUsd(model, {
    inputTokens: 400,
    outputTokens: 50,
    cacheReadTokens: 500,
    cacheCreationTokens: 100,
  });

function scriptedModel(next: (prompt: Prompt) => Step) {
  let calls = 0;
  return new MockLanguageModelV4({
    doStream: async ({ prompt }) => {
      const step = next(prompt);
      const chunks: StreamPart[] =
        typeof step === "string"
          ? [
              { type: "text-start", id: "t" },
              { type: "text-delta", id: "t", delta: step },
              { type: "text-end", id: "t" },
              { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage: USAGE },
            ]
          : [
              ...step.map(
                (call): StreamPart => ({
                  type: "tool-call",
                  toolCallId: `tc-${calls++}`,
                  toolName: call.name,
                  input: JSON.stringify(call.input ?? {}),
                }),
              ),
              {
                type: "finish",
                finishReason: { unified: "tool-calls", raw: "tool_use" },
                usage: USAGE,
              },
            ];
      return { stream: simulateReadableStream({ chunks }) };
    },
  });
}

/** Which phase a conversation is, by the system prompt it was opened with. */
const phaseOf = (prompt: Prompt) =>
  PASS_PHASES.find((p) => prompt[0].content === buildPhaseSystemPrompt(p.id))?.id;
/** Turns the model already took in this conversation. */
const turnOf = (prompt: Prompt) => prompt.filter((m) => m.role === "assistant").length;

const square = (x: number, y: number, side: number) => [
  { x, y },
  { x: x + side, y },
  { x: x + side, y: y + side },
  { x, y: y + side },
];

/** A model that does each phase's work, as lib/agent/pass/runner.test.ts does by hand. */
function diligentModel(app: FakeApp) {
  const script: Record<string, ((app: FakeApp) => Step)[]> = {
    reading: [
      () => [
        {
          name: "update_inventory",
          input: { entries: [{ source: "Quadro: grelha 400x400 (x2)", quantity: 2 }] },
        },
        // the whole 1000 × 800 page at 2 px per point: read in full
        { name: "view_page", input: { max_px: 2000 } },
      ],
      () => [{ name: "write_handoff", input: { phase: "reading", text: "Carimbo: escala 1:50." } }],
      () => "Leitura concluída.",
    ],
    planning: [
      () => [
        { name: "set_scale", input: { ratio: 50 } },
        { name: "create_location", input: { name: "Sala", polygon: square(0, 0, 200) } },
        {
          name: "create_item",
          input: {
            name: "Grelha 400x400",
            kind: "count",
            discipline: "Exaustão",
            why_not_catalog: "teste",
          },
        },
      ],
      (a) => [
        {
          name: "update_inventory",
          input: {
            entries: [
              { id: a.project().aiWorkflow?.inventory[0].id, item_id: a.project().items[0].id },
            ],
          },
        },
      ],
      () => [
        { name: "request_plan_approval", input: { summary: "Escala 1:50, 1 local, 1 linha." } },
      ],
      () => "Plano pronto.",
    ],
    marking: [
      (a) => [
        {
          name: "add_markings",
          input: {
            item_id: a.project().items[0].id,
            points: [
              { x: 10, y: 10 },
              { x: 50, y: 50 },
            ],
          },
        },
      ],
      () => "Marcado.",
    ],
    // the audit ends the pass itself: finish_check runs the review and takes the report
    checking: [
      () => [
        { name: "review_takeoff" },
        { name: "finish_check", input: { report: "Duas grelhas na Sala, sem pendências." } },
      ],
      () => "Conferido, sem pendências.",
    ],
  };
  return scriptedModel((prompt) => {
    const step = script[phaseOf(prompt) ?? ""]?.[turnOf(prompt)];
    if (!step) throw new Error("the script has no such turn");
    return step(app);
  });
}

describe("the eval running the pass as the app runs it", () => {
  it("runs each phase as its own conversation, approves the plan and measures phase by phase", async () => {
    // no one approves a plan in this app: the eval's host is what does
    const app = fakeApp();
    const model = diligentModel(app);
    const progress: string[] = [];

    const result = await runEvalPass({
      model: "claude-sonnet-5-5",
      effort: "medium",
      phases: { reading: { model: "claude-haiku-5-5", effort: "low" } },
      ctx: app.ctx,
      modelOverride: model,
      onProgress: (line) => progress.push(line),
    });

    expect(result.outcome).toEqual({ status: "done" });
    const pass = result.metrics.pass;
    if (!pass) throw new Error("no per-phase block");

    // the phases in order, each run once, with its own turns and tools
    expect(pass.runs.map((r) => [r.phase, r.attempt, r.turns, r.toolCalls, r.ended])).toEqual([
      ["reading", 1, 3, 3, "completed"],
      ["planning", 1, 4, 5, "completed"],
      ["marking", 1, 2, 1, "completed"],
      ["checking", 1, 2, 2, "completed"],
    ]);
    expect(pass.runs[0].toolsCalled).toEqual({
      update_inventory: 1,
      view_page: 1,
      write_handoff: 1,
    });
    expect(pass.runs[1].toolsCalled).toEqual({
      set_scale: 1,
      create_location: 1,
      create_item: 1,
      update_inventory: 1,
      request_plan_approval: 1,
    });
    expect(pass.runs[2].toolsCalled).toEqual({ add_markings: 1 });
    expect(pass.runs[3].toolsCalled).toEqual({ review_takeoff: 1, finish_check: 1 });
    expect(pass.runs.map((r) => r.toolErrors)).toEqual([0, 0, 0, 0]);
    expect(pass.runs.map((r) => r.imagesSent)).toEqual([1, 0, 0, 0]);

    // tokens and cost land on the phase that spent them, priced with that phase's model
    expect(pass.runs[1]).toMatchObject({
      inputTokens: 1600,
      outputTokens: 200,
      cacheReadTokens: 2000,
      cacheCreationTokens: 400,
    });
    expect(pass.runs.map((r) => [r.model, r.effort])).toEqual([
      ["claude-haiku-5-5", "low"],
      ["claude-sonnet-5-5", "medium"],
      ["claude-sonnet-5-5", "medium"],
      ["claude-sonnet-5-5", "medium"],
    ]);
    expect(pass.runs.map((r) => r.costMicroUsd)).toEqual([
      costOf("claude-haiku-5-5", 3),
      costOf("claude-sonnet-5-5", 4),
      costOf("claude-sonnet-5-5", 2),
      costOf("claude-sonnet-5-5", 2),
    ]);
    expect(pass.phases.map((p) => [p.phase, p.attempts, p.unfinished, p.turns])).toEqual([
      ["reading", 1, 0, 3],
      ["planning", 1, 0, 4],
      ["marking", 1, 0, 2],
      ["checking", 1, 0, 2],
    ]);
    // the pass is the sum of its phases
    expect(result.metrics.turns).toBe(11);
    expect(result.metrics.costMicroUsd).toBe(
      costOf("claude-haiku-5-5", 3) + costOf("claude-sonnet-5-5", 8),
    );
    expect(result.metrics.model).toBe("claude-haiku-5-5 + claude-sonnet-5-5");
    expect(result.metrics.effort).toBeUndefined();
    expect(result.metrics.toolsCalled?.update_inventory).toBe(2);

    // each conversation opens fresh: that phase's prompt, only its tools, the app's kickoff
    const opened = model.doStreamCalls.filter((call) => turnOf(call.prompt) === 0);
    expect(opened).toHaveLength(4);
    for (const [i, phase] of PASS_PHASES.entries()) {
      const call = opened[i];
      expect(call.prompt).toHaveLength(2);
      expect(call.prompt[0].content).toBe(buildPhaseSystemPrompt(phase.id));
      expect(call.prompt[1]).toMatchObject({
        role: "user",
        content: [{ type: "text", text: result.phases[i].kickoff }],
      });
      expect((call.tools ?? []).map((t) => t.name).sort()).toEqual([...phase.tools].sort());
    }
    expect(result.phases[0].kickoff).toContain("Leitura (reading)");
    expect(result.phases[2].kickoff).toContain("Plano da passada:\nEscala 1:50");
    expect(opened[0].providerOptions?.anthropic?.effort).toBe("low");
    expect(opened[1].providerOptions?.anthropic?.effort).toBe("medium");

    // the plan was approved with no one there, and the pass closed
    expect(result.candidate.aiWorkflow?.checkpoint).toMatchObject({
      status: "approved",
      auto: true,
    });
    expect(result.candidate.aiWorkflow?.finishedAt).toBeTypeOf("number");
    expect(result.candidate.measurements).toHaveLength(2);

    // the takeoff as each phase left it, and what the reading saw
    const { evidence } = result;
    expect(evidence.initial?.aiWorkflow).toEqual({ inventory: [] });
    expect(evidence.snapshots.map((s) => [s.phase, s.attempt])).toEqual([
      ["reading", 1],
      ["planning", 1],
      ["marking", 1],
      ["checking", 1],
    ]);
    expect(evidence.snapshots.map((s) => s.project.items.length)).toEqual([0, 1, 1, 1]);
    expect(evidence.snapshots.map((s) => s.project.measurements.length)).toEqual([0, 0, 2, 2]);
    expect(evidence.pages).toEqual([{ drawing: "planta.pdf", page: 1, seen: 1 }]);
    expect(evidence.finalGaps).toBeInstanceOf(Array);

    // against itself as the reference, every phase did all of its job
    const quality = passQuality(result.candidate, evidence);
    expect(quality.reading).toMatchObject({
      pagesRead: { hit: 1, total: 1, share: 1 },
      inventoryEntries: 1,
      inventoryRecall: { hit: 1, total: 1, share: 1 },
    });
    expect(quality.planning).toMatchObject({
      scales: { hit: 1, total: 1, share: 1 },
      lines: { hit: 1, total: 1, share: 1 },
      locations: { matched: 1, missed: 0, extra: 0 },
    });
    expect(quality.marking?.counts).toMatchObject({ matched: 2, missed: 0, extra: 0, recall: 1 });
    expect(quality.checking).toMatchObject({ moved: { countsF1: 0 }, verdict: "same" });

    // the report and the transcript show the pass phase by phase
    pass.quality = quality;
    const report = formatReport(
      compareTakeoffs(result.candidate, result.candidate),
      result.metrics,
    );
    expect(report).toContain("## Passada por fase");
    expect(report).toContain("Resultado: passada concluída.");
    expect(report).not.toContain("A passada não chegou ao fim");
    const transcript = formatPassTranscript(result.phases, result.metrics);
    const headings = transcript.split("\n").filter((line) => line.startsWith("## "));
    expect(headings).toEqual([
      "## Fase Leitura (reading), rodada 1",
      "## Fase Plano (planning), rodada 1",
      "## Fase Marcação · Exaustão (marking), rodada 1",
      "## Fase Conferência (checking), rodada 1",
    ]);
    expect(transcript).toContain("> Abertura: Fase da passada: Leitura (reading)");
    expect(transcript).toContain('- `set_scale` {"ratio":50}');
    expect(progress).toContain("=== Fase Plano (planning), rodada 1 ===");
    // a takeoff of one discipline marks in one conversation, as before, named with its unit
    expect(pass.runs.map((r) => r.unit)).toEqual([undefined, undefined, "Exaustão", undefined]);
    expect(progress).toContain("=== Fase Marcação · Exaustão (marking), rodada 1 ===");
    expect(report).toContain("| Marcação · Exaustão | 1 | claude-sonnet-5-5/medium |");
  });

  it("runs the marking one discipline per conversation and reports each run with its unit", async () => {
    const app = fakeApp();
    /** What the conversation was opened with: the app's kickoff. */
    const kickoffOf = (prompt: Prompt): string => {
      const first = prompt[1];
      if (first.role !== "user") return "";
      return first.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
    };
    const lineOf = (discipline: string) =>
      app.project().items.find((i) => i.system === discipline)?.id;
    const pick = (steps: Step[], turn: number): Step => {
      const step = steps[turn];
      if (step === undefined) throw new Error("the script has no such turn");
      return step;
    };
    const model = scriptedModel((prompt) => {
      const phase = phaseOf(prompt);
      const turn = turnOf(prompt);
      if (phase === "reading") {
        return pick(
          [
            [
              {
                name: "update_inventory",
                input: {
                  entries: [
                    { source: "Quadro: grelha 400x400 (x2)", quantity: 2 },
                    { source: "Quadro: difusor 300x300", quantity: 1 },
                  ],
                },
              },
              { name: "view_page", input: { max_px: 2000 } },
            ],
            [{ name: "write_handoff", input: { phase: "reading", text: "Carimbo: 1:50." } }],
            "Leitura concluída.",
          ],
          turn,
        );
      }
      if (phase === "planning") {
        const inventory = app.project().aiWorkflow?.inventory ?? [];
        return pick(
          [
            [
              { name: "set_scale", input: { ratio: 50 } },
              { name: "create_location", input: { name: "Sala", polygon: square(0, 0, 200) } },
              {
                name: "create_item",
                input: {
                  name: "Grelha 400x400",
                  kind: "count",
                  discipline: "Exaustão",
                  why_not_catalog: "teste",
                },
              },
              {
                name: "create_item",
                input: {
                  name: "Difusor 300x300",
                  kind: "count",
                  discipline: "Infra AC",
                  why_not_catalog: "teste",
                },
              },
            ],
            [
              {
                name: "update_inventory",
                input: {
                  entries: [
                    { id: inventory[0]?.id, item_id: lineOf("Exaustão") },
                    { id: inventory[1]?.id, item_id: lineOf("Infra AC") },
                  ],
                },
              },
            ],
            [
              {
                name: "request_plan_approval",
                input: { summary: "1:50, 1 local, 2 disciplinas." },
              },
            ],
            "Plano pronto.",
          ],
          turn,
        );
      }
      if (phase === "marking") {
        // every marking conversation has the same system prompt: the unit is in the kickoff
        const kickoff = kickoffOf(prompt);
        const unit = /Unidade de marcação desta conversa: (.+?) \(/.exec(kickoff)?.[1];
        if (!unit) throw new Error("a marking conversation with no unit in its kickoff");
        // the Infra AC conversation stops with nothing marked the first time
        const idle = unit === "Infra AC" && !kickoff.includes("rodada desta unidade");
        if (turn > 0 || idle) return `Marcação de ${unit} encerrada.`;
        const points =
          unit === "Exaustão"
            ? [
                { x: 10, y: 10 },
                { x: 50, y: 50 },
              ]
            : [{ x: 120, y: 20 }];
        return [{ name: "add_markings", input: { item_id: lineOf(unit), points } }];
      }
      return pick(
        [
          [
            { name: "review_takeoff" },
            { name: "finish_check", input: { report: "Grelhas e difusor conferidos." } },
          ],
          "Conferido.",
        ],
        turn,
      );
    });
    const progress: string[] = [];

    const result = await runEvalPass({
      model: "claude-sonnet-5-5",
      effort: "medium",
      ctx: app.ctx,
      modelOverride: model,
      onProgress: (line) => progress.push(line),
    });

    expect(result.outcome).toEqual({ status: "done" });
    const pass = result.metrics.pass;
    if (!pass) throw new Error("no per-phase block");
    // each discipline its own run of the marking; the one that did not get done ran again alone
    expect(pass.runs.map((r) => [r.phase, r.unit, r.attempt, r.turns, r.toolCalls])).toEqual([
      ["reading", undefined, 1, 3, 3],
      ["planning", undefined, 1, 4, 6],
      ["marking", "Exaustão", 1, 2, 1],
      ["marking", "Infra AC", 1, 1, 0],
      ["marking", "Infra AC", 2, 2, 1],
      ["checking", undefined, 1, 2, 2],
    ]);
    // the totals stay per phase: the marking is the sum of its units' runs
    expect(pass.phases.map((p) => [p.phase, p.attempts, p.turns])).toEqual([
      ["reading", 1, 3],
      ["planning", 1, 4],
      ["marking", 3, 5],
      ["checking", 1, 2],
    ]);
    expect(result.metrics.costMicroUsd).toBe(costOf("claude-sonnet-5-5", 14));

    // every marking conversation opens fresh with the same prompt and tools, and its own kickoff
    const marking = PASS_PHASES[2];
    const opened = model.doStreamCalls.filter(
      (call) => turnOf(call.prompt) === 0 && phaseOf(call.prompt) === "marking",
    );
    expect(opened).toHaveLength(3);
    for (const call of opened) {
      expect(call.prompt).toHaveLength(2);
      expect((call.tools ?? []).map((t) => t.name).sort()).toEqual([...marking.tools].sort());
    }
    const kickoffs = result.phases.filter((p) => p.run.phase === "marking").map((p) => p.kickoff);
    expect(opened.map((call) => kickoffOf(call.prompt))).toEqual(kickoffs);
    expect(kickoffs[0]).toContain("Unidade de marcação desta conversa: Exaustão");
    expect(kickoffs[0]).toContain('"Quadro: grelha 400x400 (x2)"');
    expect(kickoffs[0]).not.toContain("ifusor");
    expect(kickoffs[1]).toContain("Unidade de marcação desta conversa: Infra AC");
    expect(kickoffs[1]).not.toContain("relha");
    expect(kickoffs[2]).toContain("Esta é a 2ª rodada desta unidade");

    // the takeoff as each run left it: the first unit's markings are there before the second runs
    expect(result.evidence.snapshots.map((s) => [s.phase, s.project.measurements.length])).toEqual([
      ["reading", 0],
      ["planning", 0],
      ["marking", 2],
      ["marking", 2],
      ["marking", 3],
      ["checking", 3],
    ]);
    const quality = passQuality(result.candidate, result.evidence);
    expect(quality.marking?.counts).toMatchObject({ matched: 3, missed: 0, extra: 0, recall: 1 });

    // the report, the transcript and the progress name each run of the marking with its unit
    pass.quality = quality;
    const report = formatReport(
      compareTakeoffs(result.candidate, result.candidate),
      result.metrics,
    );
    expect(report).toContain("| Marcação · Exaustão | 1 | claude-sonnet-5-5/medium | 2 | 1 |");
    expect(report).toContain("| Marcação · Infra AC | 1 | claude-sonnet-5-5/medium | 1 | 0 |");
    expect(report).toContain("| Marcação · Infra AC | 2 | claude-sonnet-5-5/medium | 2 | 1 |");
    expect(report).toMatch(/\| Marcação \| [^\n]* \| 3 \| 5 \| 0 \|/);
    const transcript = formatPassTranscript(result.phases, result.metrics);
    expect(transcript.split("\n").filter((line) => line.startsWith("## "))).toEqual([
      "## Fase Leitura (reading), rodada 1",
      "## Fase Plano (planning), rodada 1",
      "## Fase Marcação · Exaustão (marking), rodada 1",
      "## Fase Marcação · Infra AC (marking), rodada 1",
      "## Fase Marcação · Infra AC (marking), rodada 2",
      "## Fase Conferência (checking), rodada 1",
    ]);
    expect(progress).toContain("=== Fase Marcação · Infra AC (marking), rodada 2 ===");
  });

  it("names the unit of the marking that got the pass stuck", async () => {
    const app = fakeApp();
    const diligent = diligentModel(app);
    // the marking stops every time with nothing marked
    const model = new MockLanguageModelV4({
      doStream: async (options) =>
        phaseOf(options.prompt) === "marking"
          ? scriptedModel(() => "Nada a marcar.").doStream(options)
          : diligent.doStream(options),
    });

    const result = await runEvalPass({
      model: "claude-sonnet-5-5",
      ctx: app.ctx,
      modelOverride: model,
    });

    expect(result.outcome).toMatchObject({
      status: "stuck",
      phase: "marking",
      unit: { id: "d:exaustao", label: "Exaustão" },
    });
    expect(result.metrics.pass?.runs.map((r) => [r.phase, r.unit, r.attempt])).toEqual([
      ["reading", undefined, 1],
      ["planning", undefined, 1],
      ["marking", "Exaustão", 1],
      ["marking", "Exaustão", 2],
      ["marking", "Exaustão", 3],
      ["marking", "Exaustão", 4],
    ]);
    const report = formatReport(
      compareTakeoffs(result.candidate, result.candidate),
      result.metrics,
    );
    expect(report).toContain(
      "**A passada não chegou ao fim:** travou na fase Marcação, na unidade Exaustão, que usou as suas rodadas sem terminar.",
    );
  });

  it("ends as stuck, with what was spent, when a phase never gets done", async () => {
    const app = fakeApp();
    // the model says it is done without doing the reading's work
    const model = scriptedModel(() => "Li tudo.");

    const result = await runEvalPass({
      model: "claude-sonnet-5-5",
      ctx: app.ctx,
      modelOverride: model,
    });

    expect(result.outcome).toMatchObject({ status: "stuck", phase: "reading" });
    if (result.outcome.status !== "stuck") throw new Error("not stuck");
    expect(result.outcome.missing.join(" ")).toContain("The inventory is empty");
    const pass = result.metrics.pass;
    if (!pass) throw new Error("no per-phase block");
    // the reading ran as many times as the pass allows, and each run is counted
    expect(pass.runs.map((r) => [r.phase, r.attempt, r.turns, r.ended])).toEqual([
      ["reading", 1, 1, "completed"],
      ["reading", 2, 1, "completed"],
      ["reading", 3, 1, "completed"],
      ["reading", 4, 1, "completed"],
    ]);
    expect(pass.phases).toHaveLength(1);
    expect(pass.phases[0]).toMatchObject({ phase: "reading", attempts: 4, turns: 4 });
    expect(result.metrics.costMicroUsd).toBe(costOf("claude-sonnet-5-5", 4));
    expect(result.phases[1].kickoff).toContain("Esta é a 2ª rodada desta fase");
    expect(result.evidence.snapshots).toHaveLength(4);
    expect(result.evidence.finalGaps).toBeUndefined();
    expect(result.candidate.aiWorkflow?.finishedAt).toBeUndefined();

    // the phases that never ran have no quality; the reading is judged on what it left
    const quality = passQuality(result.candidate, result.evidence);
    expect(quality.reading).toMatchObject({
      pagesRead: { hit: 0, total: 1, share: 0 },
      inventoryEntries: 0,
      inventoryRecall: null,
    });
    expect(quality.planning).toBeUndefined();
    expect(quality.marking).toBeUndefined();
    expect(quality.checking).toBeUndefined();

    const report = formatReport(
      compareTakeoffs(result.candidate, result.candidate),
      result.metrics,
    );
    expect(report).toContain("**A passada não chegou ao fim:** travou na fase Leitura");
  });

  it("counts a run cut at the turn limit as unfinished, and a refused tool as an error", async () => {
    const app = fakeApp();
    // never stops calling tools; add_markings is not a tool of the reading
    const model = scriptedModel((prompt) =>
      turnOf(prompt) === 0 ? [{ name: "get_takeoff" }] : [{ name: "add_markings" }],
    );

    const result = await runEvalPass({
      model: "claude-sonnet-5-5",
      maxTurns: 2,
      ctx: app.ctx,
      modelOverride: model,
    });

    expect(result.outcome).toMatchObject({ status: "stuck", phase: "reading" });
    const pass = result.metrics.pass;
    if (!pass) throw new Error("no per-phase block");
    expect(pass.runs.map((r) => r.ended)).toEqual(Array(4).fill("turn_limit"));
    expect(pass.runs[0]).toMatchObject({ turns: 2, toolCalls: 2, toolErrors: 1 });
    expect(pass.phases[0]).toMatchObject({ attempts: 4, unfinished: 4, turns: 8, toolErrors: 4 });
    expect(result.metrics.toolErrors).toBe(4);
  });

  it("stops the pass where a model call fails, keeping the phases already measured", async () => {
    const app = fakeApp();
    const diligent = diligentModel(app);
    const model = new MockLanguageModelV4({
      doStream: async (options) => {
        if (phaseOf(options.prompt) === "planning") throw new Error("overloaded");
        return diligent.doStream(options);
      },
    });

    const result = await runEvalPass({
      model: "claude-sonnet-5-5",
      ctx: app.ctx,
      modelOverride: model,
    });

    expect(result.outcome).toEqual({ status: "stopped", phase: "planning", reason: "error" });
    const pass = result.metrics.pass;
    if (!pass) throw new Error("no per-phase block");
    expect(pass.runs.map((r) => [r.phase, r.ended])).toEqual([
      ["reading", "completed"],
      ["planning", "error"],
    ]);
    expect(pass.runs[1].error).toContain("overloaded");
    expect(result.metrics.costMicroUsd).toBe(costOf("claude-sonnet-5-5", 3));
    expect(result.evidence.snapshots).toHaveLength(2);
  });

  it("summarises a history near the context window, as the app does, and counts that call", async () => {
    const app = fakeApp();
    const window = contextWindowForAgentModel("claude-sonnet-5-5");
    const nearFull = Math.round(window * 0.9);
    const finish = (unified: "stop" | "tool-calls"): StreamPart => ({
      type: "finish",
      finishReason: { unified, raw: unified },
      usage: {
        inputTokens: { total: nearFull, noCache: 1000, cacheRead: nearFull - 1000, cacheWrite: 0 },
        outputTokens: { total: 10, text: 10, reasoning: 0 },
      },
    });
    let calls = 0;
    let turn = 0;
    const model = new MockLanguageModelV4({
      // six turns of tools, then the model stops; the reading's work is never done
      doStream: async ({ prompt }) => {
        // a conversation that opens: the system prompt and the kickoff, nothing else
        if (prompt.length === 2) turn = 0;
        const chunks: StreamPart[] =
          turn++ < 6
            ? [
                {
                  type: "tool-call",
                  toolCallId: `tc-${calls++}`,
                  toolName: "get_takeoff",
                  input: "{}",
                },
                finish("tool-calls"),
              ]
            : [
                { type: "text-start", id: "t" },
                { type: "text-delta", id: "t", delta: "Li o que dava." },
                { type: "text-end", id: "t" },
                finish("stop"),
              ];
        return { stream: simulateReadableStream({ chunks }) };
      },
      doGenerate: async () => ({
        content: [{ type: "text", text: "- Página 1 vista por inteiro." }],
        finishReason: { unified: "stop", raw: "end_turn" },
        usage: {
          inputTokens: { total: 5000, noCache: 5000, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 300, text: 300, reasoning: 0 },
        },
        warnings: [],
      }),
    });
    const progress: string[] = [];

    const result = await runEvalPass({
      model: "claude-sonnet-5-5",
      ctx: app.ctx,
      modelOverride: model,
      onProgress: (line) => progress.push(line),
    });

    const first = result.metrics.pass?.runs[0];
    if (!first) throw new Error("no run");
    // once: after five turns the history is long enough to cut, and the next ones are too close
    expect(first).toMatchObject({ turns: 7, compactions: 1, ended: "completed" });
    expect(progress.filter((line) => line.startsWith("[contexto] "))).toHaveLength(4);
    // the summary's own call is in the run's tokens and cost
    expect(first.inputTokens).toBe(7 * 1000 + 5000);
    expect(first.outputTokens).toBe(7 * 10 + 300);
    expect(first.costMicroUsd).toBe(
      7 *
        estimateAgentCallCostMicroUsd("claude-sonnet-5-5", {
          inputTokens: 1000,
          outputTokens: 10,
          cacheReadTokens: nearFull - 1000,
          cacheCreationTokens: 0,
        }) +
        estimateAgentCallCostMicroUsd("claude-sonnet-5-5", {
          inputTokens: 5000,
          outputTokens: 300,
          cacheReadTokens: 0,
          cacheCreationTokens: 0,
        }),
    );
  });

  it("refuses a takeoff with no drawing", async () => {
    const app = fakeApp({ project: { drawings: [], activeDrawingId: null } });
    await expect(
      runEvalPass({ ctx: app.ctx, modelOverride: scriptedModel(() => "Nada a fazer.") }),
    ).rejects.toThrow("O takeoff não tem planta");
  });
});

describe("the pass against the app open in a dev tab", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("runs through when the tab was opened with &plan=auto", async () => {
    // the tab is what approves the plan: nothing on this side of the bridge can
    const app = fakeApp({ autoApprovePlan: true });
    const tab = fakeDevTab(app);
    vi.stubGlobal("fetch", tab.fetch);

    const result = await runEvalPass({
      model: "claude-sonnet-5-5",
      devUrl: "http://localhost:1420",
      modelOverride: diligentModel(app),
    });

    expect(result.outcome).toEqual({ status: "done" });
    // the pass was started in the tab before the first phase, then each phase's calls ran there
    expect(tab.called.slice(0, 2)).toEqual(["update_inventory", "get_takeoff"]);
    expect(tab.called).toContain("request_plan_approval");
    expect(result.metrics.pass?.runs.map((r) => [r.phase, r.turns, r.imagesSent])).toEqual([
      ["reading", 3, 1],
      ["planning", 4, 0],
      ["marking", 2, 0],
      ["checking", 2, 0],
    ]);
    // the takeoff read back from the tab after each phase, and the reading seen from here
    expect(result.evidence.snapshots.map((s) => s.project.measurements.length)).toEqual([
      0, 0, 2, 2,
    ]);
    expect(result.evidence.pages).toEqual([{ drawing: "planta.pdf", page: 1, seen: 1 }]);
    expect(result.evidence.finalGaps).toBeInstanceOf(Array);
    expect(result.candidate.aiWorkflow?.checkpoint).toMatchObject({
      status: "approved",
      auto: true,
    });
    // the pass ended in the tab, through finish_check, and the candidate read from it says so
    expect(result.candidate.aiWorkflow?.finishedAt).toBeTypeOf("number");
    expect(app.project().aiWorkflow?.closing?.report).toBe("Duas grelhas na Sala, sem pendências.");
  });

  it("stops at the approval when the tab was not, with the phases so far measured", async () => {
    // a pass whose plan the user chose to approve: only `&plan=auto` approves it with no one there
    const app = fakeApp({ reviewPlan: true });
    vi.stubGlobal("fetch", fakeDevTab(app).fetch);

    const result = await runEvalPass({
      model: "claude-sonnet-5-5",
      devUrl: "http://localhost:1420",
      modelOverride: diligentModel(app),
    });

    expect(result.outcome).toEqual({ status: "awaiting_approval" });
    expect(result.metrics.pass?.runs.map((r) => r.phase)).toEqual(["reading", "planning"]);
    expect(result.candidate.aiWorkflow?.checkpoint?.status).toBe("requested");
    expect(result.candidate.measurements).toHaveLength(0);
    const report = formatReport(
      compareTakeoffs(result.candidate, result.candidate),
      result.metrics,
    );
    expect(report).toContain(
      "**A passada não chegou ao fim:** parou aguardando a aprovação do plano",
    );
    expect(report).toContain("`&plan=auto`");
  });
});
