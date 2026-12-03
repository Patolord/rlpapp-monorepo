import { describe, expect, it } from "vitest";
import {
  type AiInventoryEntry,
  emptyProject,
  type Item,
  type Measurement,
  type Project,
} from "../types";
import {
  disciplineUnit,
  KITS_UNIT,
  markingProgress,
  markingState,
  markingUnits,
  NO_DISCIPLINE_UNIT,
  unitKickoff,
} from "./markingUnits";
import { approvePlan, passStep, workflowGaps } from "./workflow";

const line = (id: string, name: string, system?: string, extra: Partial<Item> = {}): Item => ({
  id,
  name,
  kind: "count",
  color: "#000",
  group: "Geral",
  materialPrice: 0,
  laborPrice: 0,
  wastePct: 0,
  ...(system ? { system } : {}),
  ...extra,
});

let seq = 0;
const mark = (itemId: string, extra: Partial<Measurement> = {}): Measurement => ({
  id: `m${++seq}`,
  itemId,
  drawingId: "d1",
  page: 0,
  points: [{ x: 10, y: 10 }],
  ...extra,
});

const marks = (itemId: string, n: number): Measurement[] =>
  Array.from({ length: n }, () => mark(itemId));

/** A takeoff with an approved plan over the given lines and inventory. */
const planned = (
  items: Item[],
  inventory: AiInventoryEntry[],
  over: Partial<Project> = {},
): Project => ({
  ...emptyProject(),
  system: "",
  drawings: [{ id: "d1", path: null, name: "planta.pdf", pages: [] }],
  items,
  aiWorkflow: {
    inventory,
    handoffs: { reading: "Lido." },
    checkpoint: { status: "approved", summary: "Plano.", requestedAt: 1, approvedAt: 2 },
  },
  ...over,
});

/** Two disciplines, a kit and a loose callout: grilles and a duct run, two splits, a damper. */
const job = (over: Partial<Project> = {}): Project =>
  planned(
    [
      line("grille", "Grelha 400x400", "Exaustão"),
      line("fan", "Ventilador VE-01", "Exaustão"),
      line("pipe", "Tubo de cobre 1/4", "Infra AC", { kind: "linear" }),
      line("drain", "Dreno PVC 25", "Infra AC", { kind: "linear" }),
    ],
    [
      { id: "e1", source: "Quadro: grelha 400x400 (x2)", itemId: "grille", quantity: 2 },
      { id: "e2", source: "Chamada: grelha no hall", itemId: "grille", quantity: 1 },
      { id: "e3", source: "Quadro: VE-01", itemId: "fan", quantity: 1 },
      { id: "e4", source: "Fluxograma: linha de líquido", itemId: "pipe" },
      { id: "e5", source: "Fluxograma: dreno", itemId: "drain" },
      { id: "e6", source: "Quadro: split 12.000 (x2)", kitId: "k1", quantity: 2 },
      { id: "e7", source: "Chamada: damper corta-fogo" },
      { id: "e8", source: "Chamada: veneziana", note: "por outros" },
    ],
    over,
  );

const summary = (project: Project) =>
  markingUnits(project).map((u) => [u.label, u.covered, u.entries, u.done]);

describe("the units of the marking", () => {
  it("is one unit per discipline, then the kits, then what has no discipline", () => {
    const units = markingUnits(job());
    expect(units.map((u) => [u.id, u.label, u.kind])).toEqual([
      ["d:exaustao", "Exaustão", "discipline"],
      ["d:infra ac", "Infra AC", "discipline"],
      ["kits", "Kits", "kits"],
      ["none", "Sem disciplina", "none"],
    ]);
    // nothing is marked: every entry that asks for a marking is open, the note is in no unit
    expect(summary(job())).toEqual([
      ["Exaustão", 0, 3, false],
      ["Infra AC", 0, 2, false],
      ["Kits", 0, 1, false],
      ["Sem disciplina", 0, 1, false],
    ]);
    expect(units.flatMap((u) => u.open.map((e) => e.id))).toEqual([
      "e1",
      "e2",
      "e3",
      "e4",
      "e5",
      "e6",
      "e7",
    ]);
    expect(units[2]).toMatchObject(KITS_UNIT);
    expect(units[3]).toMatchObject(NO_DISCIPLINE_UNIT);
  });

  it("splits the gaps of the inventory among the units, losing and adding none", () => {
    for (const project of [
      job(),
      job({ measurements: [...marks("grille", 2), mark("pipe")] }),
      job({ measurements: [...marks("grille", 3), mark("fan"), mark("pipe"), mark("drain")] }),
    ]) {
      const ofUnits = markingUnits(project).flatMap((u) => u.gaps.map((g) => g.key));
      expect([...ofUnits].sort()).toEqual(
        workflowGaps(project)
          .map((g) => g.key)
          .sort(),
      );
    }
  });

  it("counts a unit's entries covered line by line, and is done with no gap left", () => {
    // two of the three grilles: the line's two entries stay open together; the fan is covered
    const partly = job({ measurements: [...marks("grille", 2), mark("fan"), mark("pipe")] });
    expect(summary(partly)).toEqual([
      ["Exaustão", 1, 3, false],
      ["Infra AC", 1, 2, false],
      ["Kits", 0, 1, false],
      ["Sem disciplina", 0, 1, false],
    ]);
    const exaust = markingUnits(partly)[0];
    expect(exaust.open.map((e) => e.id)).toEqual(["e1", "e2"]);
    expect(exaust.gaps).toHaveLength(1);
    expect(exaust.gaps[0].message).toContain("asks for 3");

    const done = job({ measurements: [...marks("grille", 3), mark("fan")] });
    expect(summary(done)[0]).toEqual(["Exaustão", 3, 3, true]);
    expect(markingUnits(done)[0].gaps).toEqual([]);
  });

  it("covers a kit's entries with the runs of the kit", () => {
    const runs = job({
      measurements: [
        mark("pipe", { kitId: "k1", linkId: "run1" }),
        mark("drain", { kitId: "k1", linkId: "run1" }),
        mark("pipe", { kitId: "k1", linkId: "run2" }),
      ],
    });
    expect(summary(runs).find(([label]) => label === "Kits")).toEqual(["Kits", 1, 1, true]);
  });

  it("puts a line with no discipline of its own under the takeoff's", () => {
    const project = planned(
      [line("a", "Grelha"), line("b", "Difusor", "Infra AC")],
      [
        { id: "e1", source: "Grelha", itemId: "a", quantity: 1 },
        { id: "e2", source: "Difusor", itemId: "b", quantity: 1 },
      ],
      { system: " Exaustão " },
    );
    expect(markingUnits(project).map((u) => u.label)).toEqual(["Exaustão", "Infra AC"]);
    // with no discipline anywhere, the line has no tab to be marked under
    expect(markingUnits({ ...project, system: "" }).map((u) => u.label)).toEqual([
      "Infra AC",
      "Sem disciplina",
    ]);
  });

  it("keeps a takeoff of one discipline as one unit, as before the units", () => {
    const one = planned(
      [line("a", "Grelha", "Exaustão"), line("b", "Difusor", "Exaustão")],
      [
        { id: "e1", source: "Grelha", itemId: "a", quantity: 1 },
        { id: "e2", source: "Difusor", itemId: "b", quantity: 2 },
      ],
    );
    const units = markingUnits(one);
    expect(units.map((u) => u.label)).toEqual(["Exaustão"]);
    // the unit's gaps are the phase's: the kickoff of the one unit lists what the phase listed
    expect(units[0].gaps).toEqual(workflowGaps(one));
    expect(passStep(one)).toMatchObject({
      kind: "phase",
      phase: "marking",
      missing: workflowGaps(one).map((g) => g.message),
      marking: { unit: { id: "d:exaustao", label: "Exaustão" }, remaining: 1 },
    });
  });

  it("leaves out a discipline whose entries ask for no marking", () => {
    const project = planned(
      [
        line("a", "Grelha", "Exaustão"),
        line("riser", "Prumada", "Infra AC", { kind: "linear" }),
        line("typed", "Suporte", "Detecção de Incêndio", { manualQty: 12 }),
      ],
      [
        { id: "e1", source: "Grelha", itemId: "a", quantity: 1 },
        // explained by a note: the line stays in the budget with nothing drawn
        { id: "e2", source: "Prumada", itemId: "riser", note: "por estimativa" },
        // quantified by hand
        { id: "e3", source: "Suportes", itemId: "typed" },
        { id: "e4", source: "Veneziana", note: "por outros" },
      ],
    );
    expect(markingUnits(project).map((u) => u.label)).toEqual(["Exaustão"]);
    // an inventory of notes has no unit at all, and nothing to mark
    const notes = planned([], [{ id: "e1", source: "Veneziana", note: "por outros" }]);
    expect(markingUnits(notes)).toEqual([]);
    expect(markingState(markingUnits(notes))).toBeUndefined();
    expect(passStep(notes)).toMatchObject({ kind: "phase", phase: "checking" });
    expect(passStep(notes)).not.toHaveProperty("marking");
  });

  it("keeps a unit that is done in the list, so its progress stays on show", () => {
    const project = job({
      measurements: [...marks("grille", 3), mark("fan"), mark("pipe"), mark("drain")],
    });
    expect(summary(project)).toEqual([
      ["Exaustão", 3, 3, true],
      ["Infra AC", 2, 2, true],
      ["Kits", 0, 1, false],
      ["Sem disciplina", 0, 1, false],
    ]);
  });

  it("follows the inventory as it changes: the units are derived, not stored", () => {
    const before = job({ measurements: [...marks("grille", 3), mark("fan")] });
    expect(summary(before)[0]).toEqual(["Exaustão", 3, 3, true]);
    // the marking finds one more grille on the sheet: the done unit opens again
    const workflow = before.aiWorkflow;
    if (!workflow) throw new Error("no pass");
    const more: Project = {
      ...before,
      aiWorkflow: {
        ...workflow,
        inventory: [
          ...workflow.inventory,
          { id: "e9", source: "Chamada: grelha no depósito", itemId: "grille", quantity: 1 },
        ],
      },
    };
    expect(summary(more)[0]).toEqual(["Exaustão", 1, 4, false]);
    // the damper gets its line, in a discipline that had no unit: a new unit, and "Sem
    // disciplina" is gone with its only entry
    const tied: Project = {
      ...more,
      items: [...more.items, line("damper", "Damper corta-fogo", "Detecção de Incêndio")],
      aiWorkflow: {
        ...workflow,
        inventory: workflow.inventory.map((e) =>
          e.id === "e7" ? { ...e, itemId: "damper", quantity: 1 } : e,
        ),
      },
    };
    expect(markingUnits(tied).map((u) => u.label)).toEqual([
      "Exaustão",
      "Detecção de Incêndio",
      "Infra AC",
      "Kits",
    ]);
    // an entry on a line that was deleted has no discipline to go under
    const orphan: Project = { ...before, items: before.items.filter((i) => i.id !== "pipe") };
    expect(
      markingUnits(orphan)
        .find((u) => u.id === "none")
        ?.open.map((e) => e.id),
    ).toEqual(["e4", "e7"]);
  });

  it("keeps the same unit under another spelling of the discipline", () => {
    expect(disciplineUnit("  Exaustão ")).toEqual({ id: "d:exaustao", label: "Exaustão" });
    expect(disciplineUnit("EXAUSTAO").id).toBe("d:exaustao");
    expect(disciplineUnit("x".repeat(200)).id).toHaveLength(62);
  });
});

describe("the marking in the step of the pass", () => {
  it("names the first unit not done and lists only what that unit lacks", () => {
    const step = passStep(job());
    expect(step).toMatchObject({
      kind: "phase",
      phase: "marking",
      marking: {
        unit: { id: "d:exaustao", label: "Exaustão" },
        remaining: 4,
        units: [
          { id: "d:exaustao", label: "Exaustão", entries: 3, covered: 0 },
          { id: "d:infra ac", label: "Infra AC", entries: 2, covered: 0 },
          { id: "kits", label: "Kits", entries: 1, covered: 0 },
          { id: "none", label: "Sem disciplina", entries: 1, covered: 0 },
        ],
      },
    });
    if (step.kind !== "phase") throw new Error("not a phase");
    expect(step.missing).toHaveLength(2);
    expect(step.missing.join(" ")).toContain("Grelha 400x400");
    expect(step.missing.join(" ")).not.toContain("Tubo de cobre");

    // the first unit done: the next one is named, with its own gaps
    const next = passStep(job({ measurements: [...marks("grille", 3), mark("fan")] }));
    expect(next).toMatchObject({
      phase: "marking",
      marking: { unit: { id: "d:infra ac", label: "Infra AC" }, remaining: 3 },
    });
    if (next.kind !== "phase") throw new Error("not a phase");
    expect(next.missing.join(" ")).toContain("Tubo de cobre");
    expect(next.missing.join(" ")).not.toContain("Grelha");
  });

  it("reports the units to the check too, every one done and none to run", () => {
    const project = planned(
      [line("a", "Grelha", "Exaustão"), line("b", "Difusor", "Infra AC")],
      [
        { id: "e1", source: "Grelha", itemId: "a", quantity: 1 },
        { id: "e2", source: "Difusor", itemId: "b", quantity: 1 },
      ],
      { measurements: [mark("a"), mark("b")] },
    );
    const step = passStep(project);
    expect(step).toMatchObject({ kind: "phase", phase: "checking" });
    if (step.kind !== "phase") throw new Error("not a phase");
    expect(step.marking).toEqual({
      remaining: 0,
      units: [
        { id: "d:exaustao", label: "Exaustão", entries: 1, covered: 1 },
        { id: "d:infra ac", label: "Infra AC", entries: 1, covered: 1 },
      ],
    });
  });

  it("has no units before the plan is approved", () => {
    const project = job();
    const workflow = project.aiWorkflow;
    if (!workflow) throw new Error("no pass");
    const waiting: Project = {
      ...project,
      aiWorkflow: {
        ...workflow,
        checkpoint: { status: "requested", summary: "Plano.", requestedAt: 1 },
      },
    };
    expect(passStep(waiting)).toEqual({ kind: "approval" });
    expect(passStep(approvePlan(waiting, 2))).toMatchObject({ phase: "marking" });
  });
});

describe("what the conversation of one unit is told", () => {
  it("names the unit, its open entries with their lines, and the units it leaves alone", () => {
    const project = job({ measurements: [mark("fan")] });
    const text = unitKickoff(project, { id: "d:exaustao", label: "Exaustão" });
    expect(text).toContain("Unidade de marcação desta conversa: Exaustão (a disciplina Exaustão)");
    expect(text).toContain("Marque só o que é desta unidade");
    expect(text).toContain("(ainda em aberto: Infra AC, Kits, Sem disciplina)");
    expect(text).toContain("Entradas do inventário desta unidade ainda em aberto (2 de 3):");
    expect(text).toContain(
      '- "Quadro: grelha 400x400 (x2)" (entrada e1): linha "Grelha 400x400" (item_id grille), quantidade 2',
    );
    expect(text).toContain('"Chamada: grelha no hall" (entrada e2)');
    // covered already, and the other units' entries: not this conversation's work
    expect(text).not.toContain("VE-01");
    expect(text).not.toContain("Tubo de cobre");
    expect(text).not.toContain("split");
  });

  it("says what the kits and the entries with no discipline are", () => {
    const project = job();
    const kits = unitKickoff(project, KITS_UNIT);
    expect(kits).toContain("Kits (as entradas do inventário quantificadas por kit)");
    expect(kits).toContain('"Quadro: split 12.000 (x2)" (entrada e6): kit k1, quantidade 2');
    const none = unitKickoff(project, NO_DISCIPLINE_UNIT);
    expect(none).toContain("Sem disciplina (as entradas do inventário sem linha");
    expect(none).toContain('"Chamada: damper corta-fogo" (entrada e7): sem linha nem kit');
    // the last unit open has no other to leave alone
    const last = job({
      measurements: [...marks("grille", 3), mark("fan"), mark("pipe"), mark("drain")],
    });
    const workflow = last.aiWorkflow;
    if (!workflow) throw new Error("no pass");
    const onlyKits: Project = {
      ...last,
      aiWorkflow: { ...workflow, inventory: workflow.inventory.filter((e) => e.id !== "e7") },
    };
    expect(unitKickoff(onlyKits, KITS_UNIT)).not.toContain("ainda em aberto:");
  });

  it("sums up a long list of open entries", () => {
    const items = Array.from({ length: 70 }, (_, i) => line(`i${i}`, `Linha ${i}`, "Exaustão"));
    const project = planned(
      items,
      items.map((item, i) => ({
        id: `e${i}`,
        source: `Quadro ${i}`,
        itemId: item.id,
        quantity: 1,
      })),
    );
    const text = unitKickoff(project, disciplineUnit("Exaustão"));
    expect(text).toContain("ainda em aberto (70 de 70)");
    expect(text.match(/\(entrada e\d+\)/g)).toHaveLength(60);
    expect(text).toContain("- e mais 10");
  });
});

describe("the units in the panel", () => {
  it("shows each unit done, under way with what is covered, or not started", () => {
    const project = job({ measurements: [...marks("grille", 3), mark("fan"), mark("pipe")] });
    const steps = markingProgress(markingUnits(project));
    expect(steps.map((s) => s.text)).toEqual([
      "Exaustão ✓",
      "Infra AC 1/2",
      "Kits",
      "Sem disciplina",
    ]);
    expect(steps.map((s) => s.status)).toEqual(["done", "progress", "pending", "pending"]);
    expect(steps[1].detail).toBe("Infra AC: em marcação (1 de 2 entradas do inventário)");
    expect(steps[0].detail).toContain("marcação concluída");
    expect(steps[2].detail).toBe("Kits: marcação não iniciada (0 de 1 entrada do inventário)");
  });

  it("shows the unit the marking is on as under way before anything of it is covered", () => {
    expect(markingProgress(markingUnits(job())).map((s) => s.text)).toEqual([
      "Exaustão 0/3",
      "Infra AC",
      "Kits",
      "Sem disciplina",
    ]);
    // a unit past the one under way that already has something covered shows it too
    const ahead = job({ measurements: [mark("pipe")] });
    expect(markingProgress(markingUnits(ahead)).map((s) => s.text)).toEqual([
      "Exaustão 0/3",
      "Infra AC 1/2",
      "Kits",
      "Sem disciplina",
    ]);
    expect(markingProgress([])).toEqual([]);
  });
});
