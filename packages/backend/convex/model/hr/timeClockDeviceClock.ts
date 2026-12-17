/**
 * Relógio do aparelho nas marcações sem internet (Portaria 671, Anexo IX,
 * itens 4 e 5): o que o app manda junto, o que fica gravado ao lado da
 * marcação e o resumo que o painel do RH mostra. A regra (limites, estimativa,
 * tolerância) é a de `@rlpapp/shared/rh/clockSync`.
 */

import type { OfflineClockCheck, OfflineClockEvidence } from "@rlpapp/shared/rh/clockSync";
import type { Doc } from "../../_generated/dataModel";
import { toBrtTimeLabel } from "./timeClock";

/** "HH:MM:SS" em Brasília (o fuso não tem horário de verão). */
function brtTimeWithSeconds(ms: number): string {
  const seconds = Math.floor(ms / 1000) % 60;
  return `${toBrtTimeLabel(ms)}:${String(seconds).padStart(2, "0")}`;
}

/** Identificador de execução do app guardado no máximo com isto. */
const MAX_RUNTIME_ID_LENGTH = 64;

/**
 * Limpa a referência mandada pelo app antes de gravar: identificadores
 * cortados e, se algum número não serve, nenhuma referência (a marcação
 * segue como "não conferida", nunca recusada).
 */
export function sanitizeClockEvidence(
  evidence: OfflineClockEvidence | undefined
): OfflineClockEvidence | undefined {
  if (!evidence) return undefined;
  const numbers = [evidence.capturedElapsedMs, evidence.sentAt, evidence.sentElapsedMs];
  const sample = evidence.sample;
  if (sample) numbers.push(sample.offsetMs, sample.uncertaintyMs, sample.serverAt, sample.elapsedMs);
  if (!numbers.every(Number.isFinite)) return undefined;
  const id = (value: string) => value.trim().slice(0, MAX_RUNTIME_ID_LENGTH);
  return {
    runtimeId: id(evidence.runtimeId),
    capturedElapsedMs: evidence.capturedElapsedMs,
    sentAt: evidence.sentAt,
    sentElapsedMs: evidence.sentElapsedMs,
    sentRuntimeId: id(evidence.sentRuntimeId),
    sample: sample ? { ...sample, runtimeId: id(sample.runtimeId) } : undefined,
  };
}

/** O resultado como fica gravado (`clockPunches.clockCheck`): sem `null`. */
export function storedClockCheck(check: OfflineClockCheck): NonNullable<Doc<"clockPunches">["clockCheck"]> {
  return {
    status: check.status,
    reason: check.reason ?? undefined,
    estimatedAt: check.estimatedAt ?? undefined,
    deviceSkewMs: check.deviceSkewMs ?? undefined,
    uncertaintyMs: check.uncertaintyMs ?? undefined,
    earliestAt: check.earliestAt ?? undefined,
    latestAt: check.latestAt,
  };
}

export type PunchClockSummary = {
  status: OfflineClockCheck["status"];
  reason: OfflineClockCheck["reason"];
  /** Hora real estimada, "HH:MM:SS" em Brasília. */
  estimatedTimeLabel: string | null;
  deviceSkewMs: number | null;
};

/**
 * Resumo para o painel (dia da pessoa). Só marcações sem internet têm; as de
 * antes desta conferência aparecem como não conferidas, sem referência.
 */
export function punchClockSummary(punch: Doc<"clockPunches">): PunchClockSummary | null {
  if (!punch.offline) return null;
  const check = punch.clockCheck;
  if (!check) {
    return { status: "unverified", reason: "no_evidence", estimatedTimeLabel: null, deviceSkewMs: null };
  }
  return {
    status: check.status,
    reason: check.reason ?? null,
    estimatedTimeLabel:
      check.estimatedAt === undefined ? null : brtTimeWithSeconds(check.estimatedAt),
    deviceSkewMs: check.deviceSkewMs ?? null,
  };
}
