/**
 * The comparison against the estimator's workbooks (budgetCompare.ts, ductReference.ts) as text
 * for a person: Markdown, pt-BR, each number on its own line and the lists to look at under them.
 */

import type { BudgetGroupScore, BudgetLine, BudgetReport } from "./budgetCompare";
import type { UnitClass } from "./budgetLines";
import type { DuctsReport } from "./ductReference";
import { pct, qty, signedPct } from "./format";

const CLASS_LABELS: Record<UnitClass, string> = {
  count: "Contagem (pç, cj)",
  length: "Comprimento (m)",
  weight: "Peso (kg)",
  area: "Área (m²)",
  other: "Outras unidades",
};

/** How many rows a list shows before it says how many more there are. */
const LIST_LIMIT = 40;

const money = (v: number | null) =>
  v === null
    ? "—"
    : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const cell = (s: string) => s.replace(/\|/g, "/").replace(/\s+/g, " ").trim();
const tabsOf = (line: BudgetLine) => Object.keys(line.tabs).join(", ");

function scoreRow(label: string, s: BudgetGroupScore): string {
  return `| ${cell(label)} | ${s.lines} | ${s.matched} | ${pct(s.coverage)} | ${pct(s.valueCoverage)} |`;
}

function list<T>(rows: readonly T[], row: (r: T) => string): string[] {
  const out = rows.slice(0, LIST_LIMIT).map(row);
  if (rows.length > LIST_LIMIT) out.push(`| … mais ${rows.length - LIST_LIMIT} | | | |`);
  return out;
}

export function formatBudgetReport(
  report: BudgetReport,
  names: { budget: string; candidate: string },
): string {
  const r = report;
  const out: string[] = [];
  out.push(`# Takeoff contra a planilha orçamentária`, "");
  out.push(`- Planilha: ${names.budget}`, `- Candidato: ${names.candidate}`);
  out.push(
    `- Abas comparadas (${r.reference.tabs.length}): ${r.reference.tabs.join(", ") || "nenhuma"}`,
  );
  if (r.reference.tabsOutside.length > 0) {
    out.push(
      `- Abas fora do resumo da proposta, não comparadas: ${r.reference.tabsOutside.join(", ")}`,
    );
  }
  out.push(
    `- Linhas da planilha: ${r.reference.lines} (somadas por descrição), valor ${money(r.reference.value)}`,
  );
  if (r.reference.lumps.length > 0) {
    out.push(
      `- Verbas e conjuntos de equipamento, não pontuados (${r.reference.lumps.length}): ${r.reference.lumps.map((l) => cell(l.description)).join("; ")}`,
    );
  }
  if (r.reference.ductNetworks.length > 0 || r.candidateDuctNetworks.length > 0) {
    const count = (lines: readonly BudgetLine[]) => lines.reduce((s, l) => s + l.qty, 0);
    out.push(
      `- Redes de dutos (1 cj cada), comparadas pelos levantamentos de dutos: ${qty(count(r.reference.ductNetworks))} na planilha, ${qty(count(r.candidateDuctNetworks))} no takeoff`,
    );
  }
  out.push("", "## Resumo", "");
  out.push(
    `- **Linhas encontradas:** ${r.lines.matched} de ${r.reference.lines} (${pct(r.lines.recall)}); ${r.lines.missed} faltando, ${r.lines.extra} a mais no takeoff (precisão ${pct(r.lines.precision)})`,
  );
  out.push(
    `- **Cobertura das quantidades:** ${pct(r.overall.coverage)} (média de menor/maior quantidade por linha da planilha; linha faltando conta 0)`,
  );
  out.push(
    `- **Cobertura pelo valor:** ${pct(r.overall.valueCoverage)} (a mesma conta, cada linha pesando o que vale na planilha)`,
  );
  out.push(
    `- **Quantidade dentro de ±${(r.within.tolerance * 100).toFixed(0)}%:** ${r.within.lines} de ${r.lines.matched} linhas encontradas`,
  );
  out.push(`- **Na disciplina certa:** ${pct(r.tabsRight)} da quantidade das linhas encontradas`);

  out.push("", "## Por tipo de quantidade", "");
  out.push(
    "| Tipo | Linhas | Encontradas | Cobertura | Pelo valor |",
    "| --- | ---: | ---: | ---: | ---: |",
  );
  for (const [cls, s] of Object.entries(r.byClass)) {
    out.push(scoreRow(CLASS_LABELS[cls as UnitClass], s));
  }
  out.push("", "## Por aba da planilha", "");
  out.push(
    "| Aba | Linhas | Encontradas | Cobertura | Pelo valor |",
    "| --- | ---: | ---: | ---: | ---: |",
  );
  for (const t of r.byTab) out.push(scoreRow(t.tab, t));

  const off = r.matched.filter((m) => Math.abs(m.error) > r.within.tolerance + 1e-9);
  out.push("", `## Quantidades diferentes (${off.length})`, "");
  if (off.length > 0) {
    out.push(
      "| Linha da planilha | Planilha | Takeoff | Diferença | Linha do takeoff |",
      "| --- | ---: | ---: | ---: | --- |",
    );
    out.push(
      ...list(
        off,
        (m) =>
          `| ${cell(m.reference.description)} | ${qty(m.reference.qty)} ${m.reference.unit} | ${qty(m.candidateQty)} | ${signedPct(m.error)} | ${cell(m.candidate.map((c) => c.description).join(" + "))} |`,
      ),
    );
  }
  out.push("", `## Faltando no takeoff (${r.missed.length})`, "");
  if (r.missed.length > 0) {
    out.push("| Linha da planilha | Quantidade | Valor | Aba |", "| --- | ---: | ---: | --- |");
    out.push(
      ...list(
        r.missed,
        (l) =>
          `| ${cell(l.description)} | ${qty(l.qty)} ${l.unit} | ${money(l.value)} | ${cell(tabsOf(l))} |`,
      ),
    );
  }
  out.push("", `## A mais no takeoff (${r.extra.length})`, "");
  if (r.extra.length > 0) {
    out.push(
      "| Linha do takeoff | Quantidade | Valor | Disciplina |",
      "| --- | ---: | ---: | --- |",
    );
    out.push(
      ...list(
        r.extra,
        (l) =>
          `| ${cell(l.description)} | ${qty(l.qty)} ${l.unit} | ${money(l.value)} | ${cell(tabsOf(l))} |`,
      ),
    );
  }
  const right = r.matched.filter((m) => Math.abs(m.error) <= r.within.tolerance + 1e-9);
  out.push("", `## Encontradas com a quantidade certa (${right.length})`, "");
  if (right.length > 0) {
    out.push(
      "| Linha da planilha | Planilha | Takeoff | Linha do takeoff |",
      "| --- | ---: | ---: | --- |",
    );
    out.push(
      ...list(
        right,
        (m) =>
          `| ${cell(m.reference.description)} | ${qty(m.reference.qty)} ${m.reference.unit} | ${qty(m.candidateQty)} | ${cell(m.candidate.map((c) => c.description).join(" + "))} |`,
      ),
    );
  }
  return `${out.join("\n")}\n`;
}

const kg = (v: number) => `${Math.round(v).toLocaleString("pt-BR")} kg`;
const m = (v: number) => `${qty(Math.round(v * 10) / 10)} m`;

export function formatDuctsReport(report: DuctsReport): string {
  const d = report;
  const out: string[] = ["## Rede de dutos (levantamentos NBR 16401)", ""];
  out.push(
    `- **Peso:** planilhas ${kg(d.referenceKg)}, takeoff ${kg(d.candidateKg)} (${signedPct(d.kgError)})`,
  );
  out.push(`- **Comprimento:** planilhas ${m(d.referenceM)}, takeoff ${m(d.candidateM)}`);
  out.push(
    `- **Metros achados na seção certa:** ${pct(d.sizesFound)} dos metros das planilhas; ${pct(d.sizesRight)} dos metros do takeoff batem com uma seção das planilhas`,
  );
  out.push(
    "",
    "| Disciplina | Planilhas | Takeoff | Peso planilhas | Peso takeoff | Metros planilhas | Metros takeoff |",
  );
  out.push("| --- | --- | --- | ---: | ---: | ---: | ---: |");
  for (const g of d.groups) {
    out.push(
      `| ${cell(g.discipline)} | ${cell(g.referenceSystems.join(", ")) || "—"} | ${cell(g.candidateNetworks.join(", ")) || "—"} | ${kg(g.referenceKg)} | ${kg(g.candidateKg)} | ${m(g.referenceM)} | ${m(g.candidateM)} |`,
    );
  }
  out.push("", "| Seção (cm) | Metros planilhas | Metros takeoff |", "| --- | ---: | ---: |");
  out.push(...list(d.sizes, (s) => `| ${s.size} | ${m(s.referenceM)} | ${m(s.candidateM)} |`));
  const drift = d.workbooks.filter(
    (w) =>
      w.workbookKg !== null && Math.abs(w.kg - w.workbookKg) > Math.max(5, w.workbookKg * 0.02),
  );
  if (drift.length > 0) {
    out.push(
      "",
      "Peso relido diferente do que a planilha mostra (planilha alterada à mão: bitola forçada, outra chapa):",
      "",
    );
    for (const w of drift) {
      out.push(`- ${w.system}: relido ${kg(w.kg)}, planilha ${kg(w.workbookKg ?? 0)}`);
    }
  }
  return `${out.join("\n")}\n`;
}
