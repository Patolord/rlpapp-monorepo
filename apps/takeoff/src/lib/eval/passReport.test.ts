import { describe, expect, it } from "vitest";
import { emptyProject } from "../types";
import { compareTakeoffs } from "./compare";
import { rates } from "./match";
import { type EvalPassMetrics, type EvalPhaseRun, emptyUsage } from "./passMetrics";
import { outcomeLine, passSection, passSetSection, qualityLine } from "./passReport";
import { type PassQuality, shareOf } from "./phaseQuality";
import { type EvalRunMetrics, formatReport, formatSet } from "./report";
import { formatPassTranscript } from "./transcript";

const run = (
  phase: EvalPhaseRun["phase"],
  attempt: number,
  extra: Partial<EvalPhaseRun> = {},
): EvalPhaseRun => ({
  ...emptyUsage(),
  phase,
  attempt,
  model: "claude-opus-5-5",
  effort: "high",
  ended: "completed",
  turns: 10,
  inputTokens: 1000,
  outputTokens: 500,
  cacheReadTokens: 20000,
  cacheCreationTokens: 3000,
  costMicroUsd: 250_000,
  durationMs: 65_000,
  toolCalls: 12,
  toolErrors: 1,
  toolsCalled: { view_page: 12 },
  imagesSent: 8,
  ...extra,
});

const accuracy = {
  counts: { matched: 40, missed: 10, extra: 10, ...rates(40, 10, 10) },
  lengths: { matched: 80, reference: 100, candidate: 90, ...rates(80, 20, 10) },
  valueError: 0.12,
};

const quality: PassQuality = {
  reading: {
    pagesRead: shareOf(3, 4),
    pagesOutOfScope: 1,
    meanSeen: 0.9,
    inventoryEntries: 12,
    inventoryRecall: shareOf(8, 10),
    notInInventory: ["Exaustor", "Forro"],
  },
  planning: {
    scales: shareOf(4, 4),
    locations: { matched: 5, missed: 1, extra: 0, ...rates(5, 1, 0) },
    lines: shareOf(9, 10),
    linesMissing: ["Forro"],
    systems: shareOf(0, 0),
    offCatalog: shareOf(2, 11),
  },
  marking: accuracy,
  checking: {
    gaps: { total: 2, byKind: { inventory: 2 } },
    before: accuracy,
    after: { ...accuracy, valueError: 0.1 },
    moved: { countsF1: 0.031, lengthsF1: 0, valueError: -0.02 },
    verdict: "helped",
  },
};

/** A pass that ran through: the reading twice (the first cut at the turn limit, on a cheaper model). */
const donePass = (): EvalPassMetrics => {
  const runs = [
    run("reading", 1, {
      model: "claude-haiku-5-5",
      effort: "low",
      ended: "turn_limit",
      turns: 60,
      costMicroUsd: 100_000,
    }),
    run("reading", 2, { costMicroUsd: 150_000 }),
    run("planning", 1),
    run("marking", 1, { costMicroUsd: 1_000_000, compactions: 1 }),
    run("checking", 1, { costMicroUsd: 500_000 }),
  ];
  return { outcome: { status: "done" }, runs, phases: [], quality };
};

/** A pass whose reading never got done. */
const stuckPass = (): EvalPassMetrics => ({
  outcome: { status: "stuck", phase: "reading", missing: ["The inventory is empty."] },
  runs: [1, 2, 3, 4].map((attempt) =>
    run("reading", attempt, { ended: "turn_limit", costMicroUsd: 137_500 }),
  ),
  phases: [],
  quality: {
    reading: {
      pagesRead: shareOf(1, 4),
      pagesOutOfScope: 0,
      meanSeen: 0.4,
      inventoryEntries: 2,
      inventoryRecall: null,
      notInInventory: [],
    },
  },
});

const totals = (pass: EvalPassMetrics): EvalRunMetrics => ({
  model: "claude-opus-5-5",
  turns: pass.runs.reduce((s, r) => s + r.turns, 0),
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  costMicroUsd: pass.runs.reduce((s, r) => s + r.costMicroUsd, 0),
  durationMs: 1000,
  toolsCalled: {},
  imagesSent: 0,
  pass,
});

describe("each phase's quality in a line", () => {
  it("says what each phase is judged on", () => {
    expect(qualityLine("reading", quality)).toBe(
      "páginas lidas por inteiro 3/4 (75%), 1 fora do escopo · inventário com 12 entradas · linhas da referência cobertas 8/10 (80%)",
    );
    // no duct network or VRF system in the reference: that part is left out
    expect(qualityLine("planning", quality)).toBe(
      "escalas certas 4/4 (100%) · ambientes recall 83% precisão 100% · linhas da referência criadas 9/10 (90%) · linhas criadas fora do catálogo 2 de 11",
    );
    expect(qualityLine("marking", quality)).toBe(
      "contagens recall 80% precisão 80% · comprimentos recall 80% precisão 89% · erro em valor 12%",
    );
    expect(qualityLine("checking", quality)).toBe(
      "pendências na revisão final 2 · durante a conferência: contagens F1 +3 pt, comprimentos F1 0 pt, erro em valor −2 pt (ajudou)",
    );
  });

  it('writes "—" for what could not be judged', () => {
    expect(qualityLine("marking", undefined)).toBe("—");
    expect(qualityLine("planning", { reading: quality.reading })).toBe("—");
    const reading = stuckPass().quality;
    expect(qualityLine("reading", reading)).toContain(
      "linhas da referência cobertas — (o plano não ligou o inventário a linhas)",
    );
    const systems = { ...quality, planning: { ...quality.planning, systems: shareOf(1, 3) } };
    expect(qualityLine("planning", systems as PassQuality)).toContain(
      "redes de dutos e sistemas VRF 1/3 (33%)",
    );
    const noReview: PassQuality = {
      checking: {
        gaps: null,
        before: null,
        after: accuracy,
        moved: { countsF1: null, lengthsF1: null, valueError: null },
        verdict: null,
      },
    };
    expect(qualityLine("checking", noReview)).toBe(
      "pendências na revisão final — · durante a conferência: contagens F1 —, comprimentos F1 —, erro em valor —",
    );

    // neither takeoff has a location or a length: nothing to judge, not everything right
    const countsOnly: PassQuality = {
      planning: {
        scales: shareOf(0, 0),
        locations: { matched: 0, missed: 0, extra: 0, ...rates(0, 0, 0) },
        lines: shareOf(1, 1),
        linesMissing: [],
        systems: shareOf(0, 0),
        offCatalog: shareOf(0, 1),
      },
      marking: {
        counts: { matched: 1, missed: 1, extra: 0, ...rates(1, 1, 0) },
        lengths: { matched: 0, reference: 0, candidate: 0, ...rates(0, 0, 0) },
        valueError: null,
      },
    };
    expect(qualityLine("planning", countsOnly)).toBe(
      "escalas certas — · ambientes — · linhas da referência criadas 1/1 (100%) · linhas criadas fora do catálogo 0 de 1",
    );
    expect(qualityLine("marking", countsOnly)).toBe(
      "contagens recall 50% precisão 100% · comprimentos — · erro em valor —",
    );
    const oneEntry = {
      reading: { ...stuckPass().quality?.reading, inventoryEntries: 1 },
    } as PassQuality;
    expect(qualityLine("reading", oneEntry)).toContain("inventário com 1 entrada ·");
  });
});

describe("how a pass ended, in one line", () => {
  it("names the phase and what to do about it", () => {
    expect(outcomeLine({ status: "done" })).toBe("passada concluída");
    expect(outcomeLine({ status: "awaiting_approval" })).toContain("`&plan=auto`");
    expect(outcomeLine(stuckPass().outcome)).toBe(
      "travou na fase Leitura, que usou as suas rodadas sem terminar. Falta: The inventory is empty.",
    );
    expect(outcomeLine({ status: "stopped", phase: "planning", reason: "error" })).toBe(
      "parou na fase Plano: a chamada do modelo falhou",
    );
  });
});

describe("the per-phase section of one case", () => {
  it("has a line per phase with quality, cost, time and runs, then every run", () => {
    const lines = passSection(donePass());
    expect(lines.slice(0, 3)).toEqual(["## Passada por fase", "", "Resultado: passada concluída."]);
    expect(lines).toContain(
      "| Fase | Qualidade | Custo | Tempo | Rodadas | Turnos | Sem terminar |",
    );
    // the reading: two runs, summed
    expect(lines).toContain(
      `| Leitura | ${qualityLine("reading", quality)} | US$ 0,25 | 2m 10s | 2 | 70 | 1 |`,
    );
    expect(lines).toContain(
      `| Marcação | ${qualityLine("marking", quality)} | US$ 1,00 | 1m 5s | 1 | 10 | 0 |`,
    );
    expect(lines).toContain("| **Passada** | | US$ 2,00 | 5m 25s | 5 | 100 | 1 |");

    // what the line leaves out
    expect(lines).toContain(
      "- Leitura: em média 90% de cada página foi vista em zoom que dá para ler.",
    );
    expect(lines).toContain(
      "- Leitura: linhas da referência sem entrada no inventário: Exaustor; Forro",
    );
    expect(lines).toContain(
      "- Plano: linhas da referência que não existiam antes de marcar: Forro",
    );
    expect(lines).toContain("- Conferência: pendências por tipo: inventory 2.");
    expect(lines.some((l) => l.startsWith("- Conferência, antes: contagens recall 80%"))).toBe(
      true,
    );

    // each run of a phase, with its model, tokens and how it ended
    expect(lines).toContain(
      "| Leitura | 1 | claude-haiku-5-5/low | 60 | 12 | 1 | 8 | 1.000 | 500 | 20.000 | 3.000 | US$ 0,10 | 1m 5s | parou no limite de turnos |",
    );
    expect(lines).toContain(
      "| Marcação | 1 | claude-opus-5-5/high | 10 | 12 | 1 | 8 | 1.000 | 500 | 20.000 | 3.000 | US$ 1,00 | 1m 5s | terminou sozinha, contexto resumido 1x |",
    );
  });

  it("says what the calls above the long-context price band cost, and leaves it out when none", () => {
    expect(passSection(donePass()).some((l) => l.startsWith("- Contexto longo"))).toBe(false);

    const pass = donePass();
    pass.runs[0] = { ...pass.runs[0], longContextCalls: 4, longContextCostMicroUsd: 60_000 };
    pass.runs[3] = { ...pass.runs[3], longContextCalls: 1, longContextCostMicroUsd: 40_000 };
    const lines = passSection(pass);
    expect(lines).toContain(
      "- Contexto longo (prompt acima do limite em que o modelo cobra mais por token): Leitura: 4 chamadas, US$ 0,06 (24% do custo) · Marcação: 1 chamada, US$ 0,04 (4% do custo). No total: 5 chamadas, US$ 0,10 (5% do custo).",
    );
    expect(lines).toContain(
      "| Marcação | 1 | claude-opus-5-5/high | 10 | 12 | 1 | 8 | 1.000 | 500 | 20.000 | 3.000 | US$ 1,00 | 1m 5s | terminou sozinha, contexto resumido 1x; contexto longo: 1 chamada, US$ 0,04 (4% do custo) |",
    );

    // a set sums them over its cases
    const set = passSetSection([pass, donePass()]);
    expect(set).toContain(
      "- Contexto longo (prompt acima do limite em que o modelo cobra mais por token): Leitura: 4 chamadas, US$ 0,06 (12% do custo) · Marcação: 1 chamada, US$ 0,04 (2% do custo). No total: 5 chamadas, US$ 0,10 (3% do custo).",
    );
  });

  it("shows the cost of each phase with no reference to judge it by", () => {
    const lines = passSection({ ...donePass(), quality: undefined });
    expect(lines).toContain("| Plano | — | US$ 0,25 | 1m 5s | 1 | 10 | 0 |");
    expect(lines.some((l) => l.startsWith("- "))).toBe(false);
  });

  it("says only how the pass ended when no phase ran", () => {
    expect(passSection({ outcome: { status: "awaiting_approval" }, runs: [], phases: [] })).toEqual(
      [
        "## Passada por fase",
        "",
        `Resultado: ${outcomeLine({ status: "awaiting_approval" })}.`,
        "",
      ],
    );
  });

  it("goes into the case's report, with a warning when the pass did not finish", () => {
    const report = compareTakeoffs(emptyProject(), emptyProject());
    const done = formatReport(report, totals(donePass()));
    expect(done).toContain("## Custo e execução");
    expect(done).toContain("## Passada por fase");
    expect(done).not.toContain("A passada não chegou ao fim");

    const stuck = formatReport(report, totals(stuckPass()));
    expect(stuck).toContain("**A passada não chegou ao fim:** travou na fase Leitura");
    expect(stuck).toContain("| Leitura | 4 | claude-opus-5-5/high |");

    // a run that was not a pass has no such section
    const { pass: _pass, ...single } = totals(donePass());
    expect(formatReport(report, single)).not.toContain("## Passada por fase");
  });
});

describe("the per-phase section of a set", () => {
  it("sums each phase over the cases whose pass ran it", () => {
    const lines = passSetSection([donePass(), stuckPass()]);
    expect(lines[0]).toBe("## Por fase da passada");
    expect(lines).toContain(
      "2 caso(s) com a passada medida por fase: 1 concluída(s), 1 travada(s), 0 interrompida(s), 0 parada(s) na aprovação do plano.",
    );
    // both cases read: pages and covered lines summed, the inventory's size averaged
    expect(lines).toContain(
      "| Leitura | 2 | páginas lidas por inteiro 4/8 (50%), 1 fora do escopo · inventário com 7 entradas em média · linhas da referência cobertas 8/10 (80%) | US$ 0,80 | US$ 0,40 | 3m 15s | 3.0 | 55.0 | 5 |",
    );
    // only one case got to the plan
    expect(lines).toContain(
      `| Plano | 1 | ${qualityLine("planning", quality)} | US$ 0,25 | US$ 0,25 | 1m 5s | 1.0 | 10.0 | 0 |`,
    );
    expect(lines.filter((l) => l.startsWith("| Conferência |"))).toHaveLength(1);
    expect(passSetSection([])).toEqual([]);
  });

  it("comes before the cases in the set's report, when a case has it", () => {
    const report = compareTakeoffs(emptyProject(), emptyProject());
    const set = formatSet([
      { id: "obra-a", tags: ["limpo"], report, metrics: totals(donePass()) },
      { id: "obra-b", tags: ["escaneado"], report, metrics: totals(stuckPass()) },
    ]);
    expect(set).toContain("## Por fase da passada");
    expect(set.indexOf("## Por fase da passada")).toBeLessThan(set.indexOf("## Por caso"));

    const { pass: _pass, ...single } = totals(donePass());
    expect(formatSet([{ id: "obra-a", tags: [], report, metrics: single }])).not.toContain(
      "## Por fase da passada",
    );
  });
});

describe("the transcript of a pass", () => {
  it("writes the phases one after another, each run under its heading", () => {
    const pass = stuckPass();
    pass.runs[1] = { ...pass.runs[1], ended: "error", error: "overloaded" };
    const md = formatPassTranscript(
      [
        {
          run: pass.runs[0],
          kickoff: "Fase da passada: Leitura (reading).\n\nO que falta:\n- inventário",
          turns: [
            {
              turn: 1,
              text: "Vou ler a prancha.",
              reasoning: "Começo pelo carimbo.",
              tools: [
                { name: "view_page", input: { page: 1 } },
                { name: "write_handoff", input: { phase: "reading" }, error: "inventory is empty" },
              ],
            },
          ],
        },
        { run: pass.runs[1], kickoff: "Fase da passada: Leitura (reading).", turns: [] },
      ],
      totals(pass),
    );
    expect(md.split("\n")[0]).toBe("# Transcrição da passada (claude-opus-5-5)");
    expect(md).toContain("Resultado: travou na fase Leitura");
    expect(md).toContain("## Fase Leitura (reading), rodada 1");
    expect(md).toContain(
      "`claude-opus-5-5`, effort high · 10 turnos · US$ 0,14 · 1m 5s · parou no limite de turnos",
    );
    expect(md).toContain(
      "> Abertura: Fase da passada: Leitura (reading).\n> O que falta:\n> - inventário",
    );
    expect(md).toContain("### Turno 1");
    expect(md).toContain("> Raciocínio: Começo pelo carimbo.");
    expect(md).toContain('- `view_page` {"page":1}');
    expect(md).toContain('- `write_handoff` {"phase":"reading"} → erro: inventory is empty');
    expect(md).toContain("## Fase Leitura (reading), rodada 2");
    expect(md).toContain("falhou na chamada do modelo: overloaded");
  });
});
