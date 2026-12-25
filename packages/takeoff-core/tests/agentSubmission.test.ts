import { describe, expect, test } from "vitest";
import {
  type AgentSubmission,
  applySubmission,
  type CatalogMaterial,
  SubmissionError,
} from "../src/agentSubmission";
import { budgetReport, lineTotals, openDecisions } from "../src/budgetReport";
import { emptyProject, type Project, pruneLocations } from "../src/types";

const NOW = Date.UTC(2026, 11, 1);
const DAY = 86_400_000;
/** Points per metre at 1:50. */
const PPM = 72 / 0.0254 / 50;

const CATALOG: CatalogMaterial[] = [
  {
    id: "m-cobre",
    sku: "CU-14",
    name: 'Tubo de cobre 1/4"',
    group: "Tubulações",
    unit: "m",
    materialPrice: 20,
    laborPrice: 10,
    priceDate: NOW - DAY,
  },
  {
    id: "m-grelha",
    name: "Grelha 300x300",
    group: "Bocas de Ar",
    unit: "pç",
    materialPrice: 100,
    laborPrice: 0,
    priceDate: NOW - 200 * DAY,
  },
  {
    id: "m-gas",
    name: "Gás R-410A",
    group: "Geral",
    unit: "kg",
    materialPrice: 90,
    laborPrice: 0,
  },
];

const project = (): Project => ({
  ...emptyProject(),
  drawings: [{ id: "d1", path: null, name: "tipo.pdf", pages: [{ scale: null }, { scale: null }] }],
});

const apply = (p: Project, s: AgentSubmission) => applySubmission(p, s, CATALOG, NOW);

const problemsOf = (p: Project, s: AgentSubmission): readonly string[] => {
  try {
    apply(p, s);
  } catch (e) {
    if (e instanceof SubmissionError) return e.problems;
    throw e;
  }
  return [];
};

const copper = (extra: object = {}): AgentSubmission => ({
  scales: [{ drawing: "tipo.pdf", page: 1, ratio: 50 }],
  lines: [
    {
      materialId: "m-cobre",
      discipline: "infra ac",
      marks: [
        {
          drawing: "tipo.pdf",
          page: 1,
          points: [
            [100, 100],
            [100 + 10 * PPM, 100],
          ],
          room: "Pavimento tipo",
          repeat: 13,
          verticalMeters: 2.5,
          ...extra,
        },
      ],
    },
  ],
});

describe("applySubmission", () => {
  test("mede pela escala, soma a descida, multiplica pelos pavimentos e usa o preço do catálogo", () => {
    const { project: p, lines } = apply(project(), copper());
    const report = budgetReport(p, NOW);
    expect(lines[0]).toMatchObject({
      discipline: "Infra AC",
      created: true,
      fromCatalog: true,
      added: 1,
    });
    // (10 m + 2,5 m) × 13 pavimentos
    expect(lineTotals(report.tabs, lines[0].itemId)).toEqual({
      qty: 162.5,
      unit: "m",
      total: 4875,
    });
    expect(report.tabs[0].sections.map((s) => s.name)).toEqual(["Pavimento tipo"]);
    expect(p.measurements[0].ai).toBe("suggested");
    expect(p.items[0]).toMatchObject({
      byAgent: true,
      catalogId: "m-cobre",
      priceSource: "catalog",
    });
  });

  test("a sigla da aba vira o nome que a RLP usa", () => {
    const { lines } = apply(project(), {
      lines: [{ materialId: "m-grelha", discipline: "tae", quantity: 1 }],
    });
    expect(lines[0].discipline).toBe("TAE (Tomada de Ar Externo)");
  });

  test("a escala por cota dá o mesmo que a razão", () => {
    const sent = copper();
    const { project: p, lines } = apply(project(), {
      ...sent,
      scales: [{ drawing: "d1", page: 1, calibrate: { a: [0, 0], b: [4 * PPM, 0], meters: 4 } }],
    });
    expect(lineTotals(budgetReport(p, NOW).tabs, lines[0].itemId)?.qty).toBe(162.5);
  });

  test("repetir o envio não dobra as quantidades", () => {
    const first = apply(project(), copper());
    const again = apply(first.project, copper());
    expect(again.lines[0]).toMatchObject({ created: false, added: 0, skipped: 1 });
    expect(again.project.measurements).toHaveLength(1);
    expect(again.project.items).toHaveLength(1);
    expect(again.project.locations).toHaveLength(1);
  });

  test("replacePending troca só o que ninguém revisou", () => {
    const first = apply(project(), copper());
    const longer = copper({
      points: [
        [100, 200],
        [100 + 5 * PPM, 200],
      ],
    });
    const replaced = apply(first.project, { ...longer, replacePending: true });
    expect(replaced.lines[0]).toMatchObject({ replaced: 1, added: 1 });
    expect(replaced.project.measurements).toHaveLength(1);

    const reviewed: Project = {
      ...first.project,
      measurements: first.project.measurements.map((m) => ({ ...m, ai: "accepted" })),
    };
    const kept = apply(reviewed, { ...longer, replacePending: true });
    expect(kept.lines[0].replaced).toBe(0);
    expect(kept.project.measurements).toHaveLength(2);
  });

  test("a linha do agente reenviada vazia some, a de uma pessoa fica", () => {
    const first = apply(project(), copper()).project;
    const empty: AgentSubmission = {
      replacePending: true,
      lines: [{ materialId: "m-cobre", discipline: "Infra AC", marks: [] }],
    };
    const gone = apply(first, empty);
    expect(gone.lines[0]).toMatchObject({ removed: true, created: false });
    expect(gone.project.items).toHaveLength(0);
    expect(gone.project.locations).toHaveLength(0);

    const byPerson = { ...first, items: first.items.map(({ byAgent: _a, ...i }) => i) };
    expect(apply(byPerson, empty).project.items).toHaveLength(1);
  });

  test("em linha por peça cada ponto é uma peça, e a mão de obra da boca de ar é a padrão", () => {
    const { project: p, lines } = apply(project(), {
      lines: [
        {
          name: "grelha 300X300",
          discipline: "Exaustão",
          marks: [
            {
              drawing: "tipo.pdf",
              page: 2,
              points: [
                [10, 10],
                [50, 10],
                [51, 11],
                [90, 10],
              ],
            },
          ],
        },
      ],
    });
    // o terceiro ponto está em cima do segundo: é a mesma peça
    expect(lines[0]).toMatchObject({ added: 3, skipped: 1 });
    expect(p.items[0].laborPrice).toBe(45);
    expect(p.items[0].wastePct).toBe(0);
  });

  test("fora do catálogo a linha nasce sem preço e com os parecidos", () => {
    const { project: p, lines } = apply(project(), {
      lines: [
        { name: "Grelha 147x147", unit: "pç", discipline: "Exaustão", quantity: 9 },
        { name: "Gás R-410A", discipline: "Infra AC", quantity: 3 },
      ],
    });
    expect(lines[0]).toMatchObject({ fromCatalog: false });
    expect(lines[0].similar.map((s) => s.id)).toContain("m-grelha");
    expect(p.items[0]).toMatchObject({ materialPrice: 0, laborPrice: 0, manualQty: 9 });
    expect(lineTotals(budgetReport(p, NOW).tabs, lines[1].itemId)).toMatchObject({
      qty: 3,
      unit: "kg",
    });
    const again = apply(p, {
      lines: [{ name: "Grelha 147x147", discipline: "Exaustão", quantity: 8 }],
    });
    expect(again.project.items[0].manualQty).toBe(8);
  });

  test("recusa tudo e lista cada problema quando algo está errado", () => {
    const start = project();
    const problems = problemsOf(start, {
      scales: [{ drawing: "tipo.pdf", page: 9, ratio: 50 }],
      lines: [
        { materialId: "nao-existe", discipline: "Infra AC" },
        { name: "Coisa nova", discipline: "Infra AC" },
        {
          materialId: "m-cobre",
          discipline: "Infra AC",
          marks: [
            {
              drawing: "outra.pdf",
              page: 1,
              points: [
                [1, 1],
                [2, 2],
              ],
            },
            { drawing: "tipo.pdf", page: 1, points: [[1, 1]] },
            {
              drawing: "tipo.pdf",
              page: 1,
              points: [
                [1, -1],
                [2, 2],
              ],
            },
            {
              drawing: "tipo.pdf",
              page: 1,
              points: [
                [1, 1],
                [2, 2],
              ],
              repeat: 1.5,
            },
          ],
        },
      ],
      questions: [{ text: "Qual?", line: "linha que não há" }],
    });
    expect(problems).toHaveLength(8);
    expect(problems[1]).toContain("nao-existe");
    expect(start.items).toHaveLength(0);
  });

  test("não troca a escala de uma página com marcações revisadas", () => {
    const first = apply(project(), copper()).project;
    const other: AgentSubmission = { scales: [{ drawing: "d1", page: 1, ratio: 100 }] };
    expect(apply(first, other).project.drawings[0].pages[0].scale?.label).toContain("100");
    const reviewed: Project = {
      ...first,
      measurements: first.measurements.map((m) => ({ ...m, ai: "accepted" })),
    };
    expect(problemsOf(reviewed, other)[0]).toContain("marcações revisadas");
  });

  test("o ambiente só com nome dura enquanto há marcação nele", () => {
    const p = apply(project(), copper()).project;
    expect(pruneLocations(p).locations).toHaveLength(1);
    expect(pruneLocations({ ...p, measurements: [] }).locations).toHaveLength(0);
  });
});

describe("openDecisions", () => {
  const kinds = (p: Project) => openDecisions(p, NOW).map((d) => d.kind);

  test("aponta escala, preço, ambiente, perguntas e revisão pendentes", () => {
    const sent = copper();
    const { project: p } = apply(project(), {
      ...sent,
      scales: [],
      lines: [
        ...(sent.lines ?? []),
        { name: "Suporte especial", unit: "pç", discipline: "Infra AC", quantity: 2 },
        {
          materialId: "m-grelha",
          discipline: "Exaustão",
          marks: [{ drawing: "d1", page: 2, points: [[5, 5]] }],
        },
      ],
      questions: [
        { text: "A cobertura entra?", assumption: "não entra." },
        { text: "a cobertura entra?" },
      ],
    });
    expect(p.agentQuestions).toHaveLength(1);
    expect(kinds(p)).toEqual([
      "question",
      "no_scale",
      "no_price",
      "stale_price",
      "off_catalog",
      "typed_quantity",
      "no_room",
      "unreviewed",
    ]);
  });

  test("a pergunta respondida sai da lista", () => {
    const { project: p } = apply(project(), { questions: [{ text: "A cobertura entra?" }] });
    expect(kinds(p)).toEqual(["question"]);
    const answered: Project = {
      ...p,
      agentQuestions: p.agentQuestions?.map((q) => ({ ...q, answer: "Sim", answeredAt: NOW })),
    };
    expect(kinds(answered)).toEqual([]);
  });
});
