/**
 * The comparison of compare.ts as text for a person (Markdown, pt-BR), and the totals over a
 * set of cases. Each number stays on its own line: an average of everything would hide where
 * the agent is going wrong.
 */
import { formatUsdFromMicroUsd, type TakeoffAgentEffort } from "@rlpapp/shared/takeoff/agentModels";
import type { CountMark, EvalReport, LocationMiss } from "./compare";
import { formatDuration, pct, qty, signedPct } from "./format";
import { type Rates, rates } from "./match";
import type { EvalPassMetrics } from "./passMetrics";
import { longContextText, outcomeLine, passSection, passSetSection } from "./passReport";

/**
 * Cost and execution telemetry collected when running the built-in agent on an eval case. For a
 * run as a pass these are the totals of the pass, and `pass` has them phase by phase.
 */
export interface EvalRunMetrics {
  /** The model that ran; the models joined by " + " when the phases of a pass used several. */
  model: string;
  effort?: TakeoffAgentEffort;
  turns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  costMicroUsd: number;
  durationMs: number;
  toolsCalled?: Record<string, number>;
  /** Tool calls that came back as an error. */
  toolErrors?: number;
  imagesSent?: number;
  /** Model calls billed at the long-context rates and their cost (passMetrics.ts `ConversationUsage`). */
  longContextCalls?: number;
  longContextCostMicroUsd?: number;
  /** The run ended at `--max-turns` with the agent still calling tools: an unfinished takeoff. */
  stoppedAtTurnLimit?: boolean;
  /** The model call failed and the run ended there. */
  error?: string;
  /** The run as a pass: every run of a phase, the totals per phase and each phase's quality. */
  pass?: EvalPassMetrics;
}

const at = (p: { drawing: string; page: number }) => `${p.drawing} p.${p.page}`;
const xy = (p: { x: number; y: number }) => `(${p.x.toFixed(0)}, ${p.y.toFixed(0)})`;

/** Items listed per section before "e mais N". */
const LIST_LIMIT = 15;

function listed<T>(items: readonly T[], line: (item: T) => string): string[] {
  const out = items.slice(0, LIST_LIMIT).map((i) => `- ${line(i)}`);
  if (items.length > LIST_LIMIT) out.push(`- e mais ${items.length - LIST_LIMIT}`);
  return out;
}

const centre = (pts: readonly { x: number; y: number }[]) => ({
  x: pts.reduce((s, p) => s + p.x, 0) / Math.max(1, pts.length),
  y: pts.reduce((s, p) => s + p.y, 0) / Math.max(1, pts.length),
});

const locationLine = (l: LocationMiss) =>
  `${l.name || "(sem nome)"}: ${at(l)}, perto de ${xy(centre(l.points))}`;
const markLine = (m: CountMark) => `${m.item}: ${at(m)} em ${xy(m.at)}`;

/** The headline of one comparison, one line. */
export function headline(r: EvalReport): string {
  return [
    `ambientes ${pct(r.locations.f1)}`,
    `contagens ${pct(r.counts.f1)}`,
    `erro em valor ${pct(r.quantities.valueError)}`,
    `escalas erradas ${r.scales.wrong}/${r.scales.pages.length}`,
    `disciplina certa ${pct(r.disciplines.right)}`,
    `fora do catálogo com equivalente ${r.catalog.hadEquivalent}/${r.catalog.offCatalog.length}`,
  ].join(" · ");
}

const tabsLine = (tabs: Record<string, number>) =>
  Object.entries(tabs)
    .map(([tab, q]) => `${tab} ${qty(q)}`)
    .join(", ");

function linesSection(r: EvalReport): string[] {
  const { disciplines: d, catalog: c } = r;
  const out = ["## Disciplinas e catálogo", ""];
  out.push(
    `Abas da referência: ${d.referenceTabs.join(", ") || "—"}. Abas do candidato: ${d.candidateTabs.join(", ") || "—"}. Quantidade na aba certa: ${pct(d.right)} (média dos itens que os dois têm).`,
    "",
  );
  if (d.wrong.length > 0) {
    out.push(
      "Na aba errada:",
      ...listed(
        d.wrong,
        (w) => `${w.item}: referência ${tabsLine(w.reference)}; candidato ${tabsLine(w.candidate)}`,
      ),
      "",
    );
  }
  if (c.offCatalog.length === 0) out.push("Nenhum item fora do catálogo.", "");
  else {
    out.push(
      `Itens fora do catálogo: ${c.offCatalog.length}, dos quais ${c.hadEquivalent} estão onde a referência marcou um material do catálogo.`,
      ...listed(
        c.offCatalog,
        (l) => `${l.item}${l.equivalent ? ` → na referência: ${l.equivalent}` : ""}`,
      ),
      "",
    );
  }
  return out;
}

function metricsSection(m: EvalRunMetrics): string[] {
  const out = ["## Custo e execução", ""];
  const effort = m.effort ? ` (effort: ${m.effort})` : "";
  const cut = m.stoppedAtTurnLimit
    ? " (parou no limite, sem terminar)"
    : m.error
      ? " (interrompido por erro na chamada do modelo)"
      : "";
  out.push(
    `- Modelo: \`${m.model}\`${effort}`,
    `- Custo estimado: **${formatUsdFromMicroUsd(m.costMicroUsd)}**`,
    `- Turnos: ${m.turns}${cut} · Duração: ${formatDuration(m.durationMs)}${m.imagesSent !== undefined ? ` · Imagens enviadas: ${m.imagesSent}` : ""}`,
    `- Tokens: entrada ${m.inputTokens.toLocaleString("pt-BR")} · saída ${m.outputTokens.toLocaleString("pt-BR")} · cache lido ${m.cacheReadTokens.toLocaleString("pt-BR")} · cache gravado ${m.cacheCreationTokens.toLocaleString("pt-BR")}`,
  );
  const longContext = longContextText(m);
  if (longContext) {
    out.push(
      `- Contexto longo (prompt acima do limite em que o modelo cobra mais por token): ${longContext}`,
    );
  }
  if (m.error) out.push(`- Erro: ${m.error}`);
  if (m.toolsCalled && Object.keys(m.toolsCalled).length > 0) {
    const toolsSummary = Object.entries(m.toolsCalled)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name, count]) => `${name} (${count})`)
      .join(", ");
    out.push(
      `- Ferramentas: ${toolsSummary}${m.toolErrors ? ` · ${m.toolErrors} chamada(s) com erro` : ""}`,
    );
  }
  out.push("");
  if (m.pass) out.push(...passSection(m.pass));
  return out;
}

export function formatReport(r: EvalReport, metrics?: EvalRunMetrics): string {
  const out: string[] = [];
  const { locations: loc, counts, quantities, scales } = r;
  out.push(`# Avaliação: ${r.candidate || "candidato"} contra ${r.reference || "referência"}`, "");
  out.push(
    metrics
      ? `${headline(r)} · custo ${formatUsdFromMicroUsd(metrics.costMicroUsd)} (${metrics.turns} turnos)`
      : headline(r),
    "",
  );
  // a pass that did not get to its end leaves an unfinished takeoff: say so before the numbers
  if (metrics?.pass && metrics.pass.outcome.status !== "done") {
    out.push(`**A passada não chegou ao fim:** ${outcomeLine(metrics.pass.outcome)}.`, "");
  }

  if (r.drawingsMissing.length > 0) {
    out.push(
      `**Plantas da referência que o candidato não tem:** ${r.drawingsMissing.join(", ")}. O que está nelas conta como não encontrado.`,
      "",
    );
  }

  out.push("## Escalas", "");
  if (scales.pages.length === 0) out.push("A referência não tem página com escala.", "");
  else {
    out.push("| Planta | Página | Referência | Candidato | |", "| --- | --- | --- | --- | --- |");
    for (const p of scales.pages) {
      out.push(
        `| ${p.drawing} | ${p.page} | ${p.reference} | ${p.candidate ?? "sem escala"} | ${p.ok ? "ok" : "**errada**"} |`,
      );
    }
    out.push("");
  }

  out.push("## Ambientes", "");
  out.push(
    `Encontrados ${loc.matched.length} de ${loc.matched.length + loc.missed.length} (recall ${pct(loc.recall)}); ${loc.extra.length} a mais (precisão ${pct(loc.precision)}). Sobreposição média dos contornos ${pct(loc.meanIoU)}; nome certo em ${pct(loc.namesRight)} dos encontrados.`,
    "",
  );
  const renamed = loc.matched.filter((m) => !m.nameMatches);
  if (renamed.length > 0) {
    out.push("Contorno certo, nome diferente:");
    out.push(
      ...listed(renamed, (m) => `${m.name} → ${m.candidateName || "(sem nome)"} (${at(m)})`),
      "",
    );
  }
  if (loc.missed.length > 0) out.push("Faltaram:", ...listed(loc.missed, locationLine), "");
  if (loc.extra.length > 0) out.push("Sobraram:", ...listed(loc.extra, locationLine), "");

  out.push("## Contagens", "");
  out.push(
    `Marcas no lugar certo e no item certo: ${counts.matched.length} de ${counts.matched.length + counts.missed.length} (recall ${pct(counts.recall)}); ${counts.extra.length} a mais (precisão ${pct(counts.precision)}).${counts.wrongItem > 0 ? ` Das que faltaram, ${counts.wrongItem} foram marcadas no lugar certo, mas em outro item.` : ""}`,
    "",
  );
  if (counts.items.length > 0) {
    out.push(
      "| Item | Certas | Faltaram | Sobraram | Recall | Precisão |",
      "| --- | --- | --- | --- | --- | --- |",
    );
    for (const i of counts.items) {
      out.push(
        `| ${i.item} | ${i.matched} | ${i.missed} | ${i.extra} | ${pct(i.recall)} | ${pct(i.precision)} |`,
      );
    }
    out.push("");
  }
  if (counts.missed.length > 0) out.push("Faltaram:", ...listed(counts.missed, markLine), "");
  if (counts.extra.length > 0) out.push("Sobraram:", ...listed(counts.extra, markLine), "");

  out.push("## Quantidades por item", "");
  out.push(
    `Erro em valor ${pct(quantities.valueError)} (diferença de quantidade pesada pelo preço de cada item na referência). Por tipo: contagens ${pct(quantities.byKind.count)}, lineares ${pct(quantities.byKind.linear)}, áreas ${pct(quantities.byKind.area)}.`,
    "",
  );
  if (quantities.candidateUnscaled > 0) {
    out.push(
      `${quantities.candidateUnscaled} marcação(ões) do candidato estão em página sem escala e contam como zero.`,
      "",
    );
  }
  if (quantities.rows.length > 0) {
    out.push(
      "| Item | Un. | Referência | Candidato | Erro | |",
      "| --- | --- | --- | --- | --- | --- |",
    );
    for (const row of quantities.rows) {
      const note =
        row.status === "missing"
          ? "não levantado"
          : row.status === "extra"
            ? "não existe na referência"
            : "";
      out.push(
        `| ${row.item} | ${row.unit} | ${qty(row.reference)} | ${qty(row.candidate)} | ${signedPct(row.error)} | ${note} |`,
      );
    }
    out.push("");
  }

  out.push(...linesSection(r));

  const reviewed = r.review.accepted + r.review.edited + r.review.rejected;
  if (reviewed + r.review.pending > 0) {
    out.push(
      "## Revisão no app",
      "",
      `Sugestões da IA neste arquivo: ${r.review.accepted} aceitas, ${r.review.edited} corrigidas, ${r.review.rejected} descartadas, ${r.review.pending} pendentes.`,
      "",
    );
  }

  const skipped = [
    r.notCompared.derived.length > 0
      ? `redes de dutos e sistemas VRF (${r.notCompared.derived.join(", ")})`
      : "",
    r.notCompared.typedByHand.length > 0
      ? `quantidades digitadas e verticais (${r.notCompared.typedByHand.join(", ")})`
      : "",
  ].filter(Boolean);
  if (skipped.length > 0) {
    out.push("## Fora da comparação", "", `Não dá para ler na planta: ${skipped.join("; ")}.`, "");
  }
  if (metrics) {
    out.push(...metricsSection(metrics));
  }
  return out.join("\n");
}

export interface CaseResult {
  id: string;
  tags: string[];
  report: EvalReport;
  metrics?: EvalRunMetrics;
}

export interface SetTotals {
  cases: number;
  locations: Rates;
  counts: Rates;
  /** Cases with at least one page at the wrong scale. */
  casesWithWrongScale: number;
  /** Mean of the cases' value errors; null when no case has one. */
  valueError: number | null;
  /** Mean share of quantity on the reference's tab; null when no case has a line in common. */
  disciplinesRight: number | null;
  /** Off-catalog lines placed where the reference used a catalog material, summed. */
  offCatalogWithEquivalent: number;
  /** Total estimated cost across cases with metrics (null when none carried metrics). */
  totalCostMicroUsd: number | null;
  /** Mean estimated cost per measured case (null when none carried metrics). */
  meanCostMicroUsd: number | null;
  /** Mean turns per measured case (null when none carried metrics). */
  meanTurns: number | null;
}

const mean = (values: (number | null)[]): number | null => {
  const set = values.filter((v): v is number => v !== null);
  return set.length === 0 ? null : set.reduce((s, v) => s + v, 0) / set.length;
};

/** Totals over cases: marks and locations are summed before the rates, so big sheets weigh more. */
export function totalsOf(results: readonly CaseResult[]): SetTotals {
  const sum = (pick: (r: EvalReport) => number) => results.reduce((s, c) => s + pick(c.report), 0);
  const measured = results.map((c) => c.metrics).filter((m): m is EvalRunMetrics => Boolean(m));
  const totalCostMicroUsd =
    measured.length > 0 ? measured.reduce((s, m) => s + m.costMicroUsd, 0) : null;
  const meanCostMicroUsd =
    totalCostMicroUsd !== null ? Math.round(totalCostMicroUsd / measured.length) : null;
  const meanTurns =
    measured.length > 0 ? measured.reduce((s, m) => s + m.turns, 0) / measured.length : null;
  return {
    cases: results.length,
    locations: rates(
      sum((r) => r.locations.matched.length),
      sum((r) => r.locations.missed.length),
      sum((r) => r.locations.extra.length),
    ),
    counts: rates(
      sum((r) => r.counts.matched.length),
      sum((r) => r.counts.missed.length),
      sum((r) => r.counts.extra.length),
    ),
    casesWithWrongScale: results.filter((c) => c.report.scales.wrong > 0).length,
    valueError: mean(results.map((c) => c.report.quantities.valueError)),
    disciplinesRight: mean(results.map((c) => c.report.disciplines.right)),
    offCatalogWithEquivalent: sum((r) => r.catalog.hadEquivalent),
    totalCostMicroUsd,
    meanCostMicroUsd,
    meanTurns,
  };
}

/** The table of a set of cases, with a line per tag (the kind of problem the PDF has). */
export function formatSet(results: readonly CaseResult[]): string {
  const out: string[] = ["# Avaliação do conjunto", ""];
  const hasCost = results.some((c) => Boolean(c.metrics));
  const row = (label: string, t: SetTotals) => {
    const base = `| ${label} | ${t.cases} | ${pct(t.locations.recall)} | ${pct(t.locations.precision)} | ${pct(t.counts.recall)} | ${pct(t.counts.precision)} | ${pct(t.valueError)} | ${t.casesWithWrongScale} | ${pct(t.disciplinesRight)} | ${t.offCatalogWithEquivalent} |`;
    if (!hasCost) return base;
    const costStr = t.totalCostMicroUsd !== null ? formatUsdFromMicroUsd(t.totalCostMicroUsd) : "—";
    const avgCostStr =
      t.meanCostMicroUsd !== null ? formatUsdFromMicroUsd(t.meanCostMicroUsd) : "—";
    const turnsStr = t.meanTurns !== null ? t.meanTurns.toFixed(1) : "—";
    return `${base} ${costStr} | ${avgCostStr} | ${turnsStr} |`;
  };
  const header = hasCost
    ? [
        "| | Casos | Ambientes: recall | precisão | Contagens: recall | precisão | Erro em valor | Casos com escala errada | Disciplina certa | Fora do catálogo com equivalente | Custo total | Custo médio | Turnos médios |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      ]
    : [
        "| | Casos | Ambientes: recall | precisão | Contagens: recall | precisão | Erro em valor | Casos com escala errada | Disciplina certa | Fora do catálogo com equivalente |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      ];
  out.push(...header, row("**Todos**", totalsOf(results)));
  const tags = [...new Set(results.flatMap((c) => c.tags))].sort((a, b) =>
    a.localeCompare(b, "pt-BR"),
  );
  for (const tag of tags) {
    out.push(row(tag, totalsOf(results.filter((c) => c.tags.includes(tag)))));
  }
  out.push("");
  out.push(...passSetSection(results.flatMap((c) => (c.metrics?.pass ? [c.metrics.pass] : []))));
  out.push("## Por caso", "");
  for (const c of results) {
    const costNote = c.metrics
      ? ` · custo ${formatUsdFromMicroUsd(c.metrics.costMicroUsd)} (${c.metrics.turns} turnos, ${c.metrics.model}${c.metrics.effort ? `/${c.metrics.effort}` : ""})`
      : "";
    out.push(
      `- **${c.id}**${c.tags.length ? ` (${c.tags.join(", ")})` : ""}: ${headline(c.report)}${costNote}`,
    );
  }
  out.push("");
  return out.join("\n");
}
