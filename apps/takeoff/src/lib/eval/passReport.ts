/**
 * The per-phase part of the eval's report (Markdown, pt-BR): for one case, a table with each
 * phase's quality, cost, time and runs, then every run of a phase with its tokens (a run of the
 * marking named with the unit, the discipline, it was for); for a set, the same phases summed
 * over the cases. report.ts puts these sections in its reports.
 */
import { formatUsdFromMicroUsd } from "@rlpapp/shared/takeoff/agentModels";
import {
  TAKEOFF_PASS_PHASE_IDS,
  type TakeoffPassPhaseId,
  takeoffPassPhase,
  takeoffPassRunLabel,
} from "@rlpapp/shared/takeoff/agentPass";
import type { PassOutcome } from "../agent/pass/runner";
import { formatDuration, pct, points, qty } from "./format";
import type { Rates } from "./match";
import {
  type ConversationEnd,
  type ConversationUsage,
  type EvalPassMetrics,
  type EvalPhaseRun,
  type EvalPhaseTotals,
  phaseTotals,
  sumUsage,
} from "./passMetrics";
import { type Accuracy, combineQuality, type PassQuality, type Share } from "./phaseQuality";

export const phaseLabel = (id: TakeoffPassPhaseId): string => takeoffPassPhase(id).label;

/** One run by name: the phase and, for a run of the marking, the unit it was for. */
export const runLabel = (run: Pick<EvalPhaseRun, "phase" | "unit">): string =>
  takeoffPassRunLabel(run.phase, run.unit);

export const ENDED_LABELS: Record<ConversationEnd, string> = {
  completed: "terminou sozinha",
  turn_limit: "parou no limite de turnos",
  token_limit: "parou no limite de tokens de saída",
  no_text: "terminou sem texto final",
  error: "falhou na chamada do modelo",
};

const STOP_REASONS: Record<string, string> = {
  error: "a chamada do modelo falhou",
  aborted: "interrompida",
  skipped: "a rodada não pôde começar",
};

/** How the pass ended, in one line. */
export function outcomeLine(outcome: PassOutcome): string {
  switch (outcome.status) {
    case "done":
      return "passada concluída";
    case "awaiting_approval":
      return "parou aguardando a aprovação do plano: abra a aba do app com `&plan=auto` para o plano ser aprovado sozinho";
    case "stuck":
      return `travou na fase ${phaseLabel(outcome.phase)}${outcome.unit ? `, na unidade ${outcome.unit.label}` : ""}, que usou as suas rodadas sem terminar. Falta: ${outcome.missing.slice(0, 3).join(" · ") || "—"}`;
    case "stopped":
      return `parou na fase ${phaseLabel(outcome.phase)}: ${STOP_REASONS[outcome.reason] ?? outcome.reason}`;
  }
}

const usd = formatUsdFromMicroUsd;
const int = (v: number) => v.toLocaleString("pt-BR");

/**
 * The model calls billed at the long-context rates (a prompt above the model's threshold, where
 * every token costs more: Haiku 5.5 from 100K tokens, five times) and their share of the cost;
 * null when there were none.
 */
export function longContextText(
  usage: Pick<ConversationUsage, "costMicroUsd" | "longContextCalls" | "longContextCostMicroUsd">,
): string | null {
  const calls = usage.longContextCalls ?? 0;
  if (calls === 0) return null;
  const cost = usage.longContextCostMicroUsd ?? 0;
  const share = usage.costMicroUsd > 0 ? Math.round((cost / usage.costMicroUsd) * 100) : 0;
  return `${calls} chamada${calls === 1 ? "" : "s"}, ${usd(cost)} (${share}% do custo)`;
}

/** The line under a per-phase table on the long-context calls: each phase that had them, then the whole. */
function longContextLines(
  phases: readonly (ConversationUsage & { phase: TakeoffPassPhaseId })[],
  all: ConversationUsage,
): string[] {
  const total = longContextText(all);
  if (!total) return [];
  const each = phases.flatMap((p) => {
    const text = longContextText(p);
    return text ? [`${phaseLabel(p.phase)}: ${text}`] : [];
  });
  return [
    `- Contexto longo (prompt acima do limite em que o modelo cobra mais por token): ${each.join(" · ")}. No total: ${total}.`,
    "",
  ];
}
const shareText = (s: Share): string =>
  s.share === null ? "—" : `${qty(s.hit)}/${qty(s.total)} (${pct(s.share)})`;
const modelOf = (run: Pick<EvalPhaseRun, "model" | "effort">) =>
  `${run.model}${run.effort ? `/${run.effort}` : ""}`;

const VERDICTS = { helped: "ajudou", hurt: "atrapalhou", same: "não mudou" } as const;

/**
 * Recall and precision of one kind of thing; "—" when neither takeoff has any of it (match.ts
 * counts that as agreement, which in a table would read as a phase that got everything right).
 */
const ratesText = (label: string, r: Rates, none: boolean): string =>
  none ? `${label} —` : `${label} recall ${pct(r.recall)} precisão ${pct(r.precision)}`;

const accuracyText = (a: Accuracy): string =>
  [
    ratesText("contagens", a.counts, a.counts.matched + a.counts.missed + a.counts.extra === 0),
    ratesText("comprimentos", a.lengths, a.lengths.reference === 0 && a.lengths.candidate === 0),
    `erro em valor ${pct(a.valueError)}`,
  ].join(" · ");

/**
 * One phase's quality in a line; "—" when it was not measured (no reference, or the phase did
 * not run). `averaged` words the plain counts of a set, which are means over its cases.
 */
export function qualityLine(
  phase: TakeoffPassPhaseId,
  quality: PassQuality | undefined,
  averaged = false,
): string {
  const mean = averaged ? " em média" : "";
  if (phase === "reading" && quality?.reading) {
    const r = quality.reading;
    return [
      `páginas lidas por inteiro ${shareText(r.pagesRead)}${r.pagesOutOfScope > 0 ? `, ${r.pagesOutOfScope} fora do escopo` : ""}`,
      `inventário com ${qty(r.inventoryEntries)} ${r.inventoryEntries === 1 ? "entrada" : "entradas"}${mean}`,
      `linhas da referência cobertas ${r.inventoryRecall ? shareText(r.inventoryRecall) : "— (o plano não ligou o inventário a linhas)"}`,
    ].join(" · ");
  }
  if (phase === "planning" && quality?.planning) {
    const p = quality.planning;
    return [
      `escalas certas ${shareText(p.scales)}`,
      ratesText(
        "ambientes",
        p.locations,
        p.locations.matched + p.locations.missed + p.locations.extra === 0,
      ),
      `linhas da referência criadas ${shareText(p.lines)}`,
      ...(p.systems.total > 0 ? [`redes de dutos e sistemas VRF ${shareText(p.systems)}`] : []),
      `linhas criadas fora do catálogo ${qty(p.offCatalog.hit)} de ${qty(p.offCatalog.total)}`,
    ].join(" · ");
  }
  if (phase === "marking" && quality?.marking) return accuracyText(quality.marking);
  if (phase === "checking" && quality?.checking) {
    const c = quality.checking;
    return [
      `pendências na revisão final ${c.gaps ? `${qty(c.gaps.total)}${mean}` : "—"}`,
      `durante a conferência: contagens F1 ${points(c.moved.countsF1)}, comprimentos F1 ${points(c.moved.lengthsF1)}, erro em valor ${points(c.moved.valueError)}${c.verdict ? ` (${VERDICTS[c.verdict]})` : ""}`,
    ].join(" · ");
  }
  return "—";
}

/** What the table's line leaves out: the names and the before and after. */
function qualityDetails(quality: PassQuality): string[] {
  const out: string[] = [];
  const named = (label: string, names: readonly string[]) => {
    if (names.length === 0) return;
    const shown = names.slice(0, 15).join("; ");
    out.push(`- ${label}: ${shown}${names.length > 15 ? `; e mais ${names.length - 15}` : ""}`);
  };
  if (quality.reading) {
    const r = quality.reading;
    if (r.meanSeen !== null) {
      out.push(
        `- Leitura: em média ${pct(r.meanSeen)} de cada página foi vista em zoom que dá para ler.`,
      );
    }
    named("Leitura: linhas da referência sem entrada no inventário", r.notInInventory);
  }
  if (quality.planning) {
    named(
      "Plano: linhas da referência que não existiam antes de marcar",
      quality.planning.linesMissing,
    );
  }
  if (quality.checking) {
    const c = quality.checking;
    if (c.gaps && c.gaps.total > 0) {
      const kinds = Object.entries(c.gaps.byKind)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([kind, n]) => `${kind} ${n}`)
        .join(", ");
      out.push(`- Conferência: pendências por tipo: ${kinds}.`);
    }
    if (c.before) out.push(`- Conferência, antes: ${accuracyText(c.before)}.`);
    out.push(`- Conferência, depois: ${accuracyText(c.after)}.`);
  }
  return out;
}

/** The per-phase section of one case's report. */
export function passSection(pass: EvalPassMetrics): string[] {
  const out = ["## Passada por fase", "", `Resultado: ${outcomeLine(pass.outcome)}.`, ""];
  const phases = phaseTotals(pass.runs);
  if (phases.length === 0) return out;
  out.push(
    "| Fase | Qualidade | Custo | Tempo | Rodadas | Turnos | Sem terminar |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  );
  for (const p of phases) {
    out.push(
      `| ${phaseLabel(p.phase)} | ${qualityLine(p.phase, pass.quality)} | ${usd(p.costMicroUsd)} | ${formatDuration(p.durationMs)} | ${p.attempts} | ${p.turns} | ${p.unfinished} |`,
    );
  }
  const all = sumUsage(pass.runs);
  out.push(
    `| **Passada** | | ${usd(all.costMicroUsd)} | ${formatDuration(all.durationMs)} | ${pass.runs.length} | ${all.turns} | ${pass.runs.filter((r) => r.ended !== "completed").length} |`,
    "",
  );
  out.push(...longContextLines(phases, all));
  const details = pass.quality ? qualityDetails(pass.quality) : [];
  if (details.length > 0) out.push(...details, "");

  out.push(
    "| Fase | Rodada | Modelo | Turnos | Ferramentas | Erros de ferramenta | Imagens | Entrada | Saída | Cache lido | Cache gravado | Custo | Tempo | Como terminou |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  );
  for (const r of pass.runs) {
    out.push(
      `| ${runLabel(r)} | ${r.attempt} | ${modelOf(r)} | ${r.turns} | ${r.toolCalls} | ${r.toolErrors} | ${r.imagesSent} | ${int(r.inputTokens)} | ${int(r.outputTokens)} | ${int(r.cacheReadTokens)} | ${int(r.cacheCreationTokens)} | ${usd(r.costMicroUsd)} | ${formatDuration(r.durationMs)} | ${ENDED_LABELS[r.ended]}${r.compactions > 0 ? `, contexto resumido ${r.compactions}x` : ""}${longContextText(r) ? `; contexto longo: ${longContextText(r)}` : ""} |`,
    );
  }
  out.push("");
  return out;
}

/** The per-phase section of a set: each phase over the cases whose pass ran it. */
export function passSetSection(passes: readonly EvalPassMetrics[]): string[] {
  if (passes.length === 0) return [];
  const ended = (status: PassOutcome["status"]) =>
    passes.filter((p) => p.outcome.status === status).length;
  const out = [
    "## Por fase da passada",
    "",
    `${passes.length} caso(s) com a passada medida por fase: ${ended("done")} concluída(s), ${ended("stuck")} travada(s), ${ended("stopped")} interrompida(s), ${ended("awaiting_approval")} parada(s) na aprovação do plano.`,
    "",
    "| Fase | Casos | Qualidade | Custo total | Custo médio | Tempo médio | Rodadas por caso | Turnos por caso | Rodadas sem terminar |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  const quality = combineQuality(passes.flatMap((p) => (p.quality ? [p.quality] : [])));
  const totals: EvalPhaseTotals[] = [];
  for (const phase of TAKEOFF_PASS_PHASE_IDS) {
    const cases = passes.filter((p) => p.runs.some((r) => r.phase === phase)).length;
    const [total] = phaseTotals(passes.flatMap((p) => p.runs).filter((r) => r.phase === phase));
    if (!total || cases === 0) continue;
    totals.push(total);
    out.push(
      `| ${phaseLabel(phase)} | ${cases} | ${qualityLine(phase, quality, true)} | ${usd(total.costMicroUsd)} | ${usd(Math.round(total.costMicroUsd / cases))} | ${formatDuration(total.durationMs / cases)} | ${(total.attempts / cases).toFixed(1)} | ${(total.turns / cases).toFixed(1)} | ${total.unfinished} |`,
    );
  }
  out.push("", ...longContextLines(totals, sumUsage(totals)));
  return out;
}
