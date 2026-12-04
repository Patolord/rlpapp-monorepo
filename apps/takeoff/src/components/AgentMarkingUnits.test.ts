import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { WorkflowPhase } from "../lib/agent/workflow";
import { emptyProject, type Item, type Project } from "../lib/types";
import { AgentMarkingUnits } from "./AgentMarkingUnits";

const line = (id: string, name: string, system: string): Item => ({
  id,
  name,
  kind: "count",
  color: "#000",
  group: "Geral",
  materialPrice: 0,
  laborPrice: 0,
  wastePct: 0,
  system,
});

const mark = (id: string, itemId: string) => ({
  id,
  itemId,
  drawingId: "d1",
  page: 0,
  points: [{ x: 10, y: 10 }],
});

/** An approved plan over three disciplines: one marked, one half marked, one untouched. */
const project: Project = {
  ...emptyProject(),
  items: [
    line("grille", "Grelha", "Exaustão"),
    line("split", "Split", "Infra AC"),
    line("drain", "Dreno", "Infra AC"),
    line("fan", "Ventilador", "Equipamentos"),
  ],
  measurements: [mark("m1", "grille"), mark("m2", "split")],
  aiWorkflow: {
    inventory: [
      { id: "e1", source: "Grelha", itemId: "grille", quantity: 1 },
      { id: "e2", source: "Split", itemId: "split", quantity: 1 },
      { id: "e3", source: "Dreno", itemId: "drain", quantity: 2 },
      { id: "e4", source: "Ventilador", itemId: "fan", quantity: 1 },
    ],
    handoffs: { reading: "Lido." },
    checkpoint: { status: "approved", summary: "Plano", requestedAt: 1, approvedAt: 2 },
  },
};

/** The line as a person reads it: the text of each unit, in order. */
const shown = (phase: WorkflowPhase, of: Project = project): string[] => {
  const html = renderToStaticMarkup(createElement(AgentMarkingUnits, { project: of, phase }));
  return [...html.matchAll(/<li[^>]*>(.*?)<\/li>/g)].map(([, inner]) =>
    inner
      .replace(/<svg.*?<\/svg>/g, "✓")
      .replace(/<span aria-hidden="true"[^>]*>.*?<\/span>/g, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
};

describe("the units of the marking in the panel", () => {
  it("shows each unit done, under way with entries covered, or not started", () => {
    expect(shown("marking")).toEqual(["Exaustão ✓", "Infra AC 1/2", "Equipamentos"]);
    const html = renderToStaticMarkup(
      createElement(AgentMarkingUnits, { project, phase: "marking" }),
    );
    expect(html).toContain('aria-label="Unidades da marcação"');
    expect(html).toContain('title="Infra AC: em marcação (1 de 2 entradas do inventário)"');
    // one unit is the one under way
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
  });

  it("stays on show after the marking, every unit done", () => {
    const done: Project = {
      ...project,
      measurements: [
        ...project.measurements,
        mark("m3", "drain"),
        mark("m4", "drain"),
        mark("m5", "fan"),
      ],
    };
    expect(shown("checking", done)).toEqual(["Exaustão ✓", "Infra AC ✓", "Equipamentos ✓"]);
  });

  it("shows nothing before the plan is approved, nor for a pass with nothing to mark", () => {
    expect(shown("reading")).toEqual([]);
    expect(shown("planning")).toEqual([]);
    const notes: Project = {
      ...project,
      aiWorkflow: {
        inventory: [{ id: "e1", source: "Veneziana", note: "por outros" }],
        checkpoint: { status: "approved", summary: "Plano", requestedAt: 1, approvedAt: 2 },
      },
    };
    expect(
      renderToStaticMarkup(createElement(AgentMarkingUnits, { project: notes, phase: "checking" })),
    ).toBe("");
  });
});
