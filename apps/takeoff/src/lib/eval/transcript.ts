/**
 * What the agent said and called on each turn of an eval run, as Markdown: the way to read why
 * a run went the way it did. A pass is written phase after phase, each run under its heading.
 */
import { formatUsdFromMicroUsd } from "@rlpapp/shared/takeoff/agentModels";
import type { EvalTranscriptTurn } from "./conversation";
import { formatDuration } from "./format";
import type { EvalPhaseRun } from "./passMetrics";
import { ENDED_LABELS, outcomeLine, phaseLabel } from "./passReport";
import type { EvalRunMetrics } from "./report";

/** One run of a phase with what was said in it. */
export interface PhaseTranscript {
  run: EvalPhaseRun;
  /** The message that opened the phase's conversation (pass/runner.ts `phaseKickoff`). */
  kickoff: string;
  turns: EvalTranscriptTurn[];
}

function turnLines(turn: EvalTranscriptTurn, heading: string): string[] {
  const out = [`${heading} Turno ${turn.turn}`, ""];
  if (turn.reasoning?.trim())
    out.push(`> Raciocínio: ${turn.reasoning.trim().replace(/\n+/g, "\n> ")}`, "");
  if (turn.text.trim()) out.push(turn.text.trim(), "");
  for (const call of turn.tools) {
    const failed = call.error ? ` → erro: ${call.error}` : "";
    out.push(`- \`${call.name}\` ${JSON.stringify(call.input ?? {})}${failed}`);
  }
  if (turn.tools.length > 0) out.push("");
  return out;
}

/** The transcript of a single conversation, one section per turn. */
export function formatTranscript(
  transcript: EvalTranscriptTurn[],
  metrics: EvalRunMetrics,
): string {
  const effort = metrics.effort ? `, effort ${metrics.effort}` : "";
  const out = [`# Transcrição do agente (${metrics.model}${effort})`, ""];
  for (const turn of transcript) out.push(...turnLines(turn, "##"));
  if (metrics.stoppedAtTurnLimit) {
    out.push(
      `Parou no limite de ${metrics.turns} turnos, com o agente ainda chamando ferramentas.`,
      "",
    );
  }
  if (metrics.error) out.push(`Interrompido por erro na chamada do modelo: ${metrics.error}`, "");
  return out.join("\n");
}

/** The transcript of a pass: its phases one after another, each run with a heading. */
export function formatPassTranscript(phases: PhaseTranscript[], metrics: EvalRunMetrics): string {
  const out = [`# Transcrição da passada (${metrics.model})`, ""];
  if (metrics.pass) out.push(`Resultado: ${outcomeLine(metrics.pass.outcome)}.`, "");
  for (const { run, kickoff, turns } of phases) {
    out.push(`## Fase ${phaseLabel(run.phase)} (${run.phase}), rodada ${run.attempt}`, "");
    out.push(
      `\`${run.model}\`${run.effort ? `, effort ${run.effort}` : ""} · ${run.turns} turnos · ${formatUsdFromMicroUsd(run.costMicroUsd)} · ${formatDuration(run.durationMs)} · ${ENDED_LABELS[run.ended]}${run.error ? `: ${run.error}` : ""}`,
      "",
      `> Abertura: ${kickoff.trim().replace(/\n+/g, "\n> ")}`,
      "",
    );
    for (const turn of turns) out.push(...turnLines(turn, "###"));
  }
  return out.join("\n");
}
