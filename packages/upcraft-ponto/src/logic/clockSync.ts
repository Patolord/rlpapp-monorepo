/**
 * Relógio do REP-P (Portaria MTP 671/2021, Anexo IX).
 *
 * - Item 2: o REP-P precisa ter ou acessar um relógio sincronizado com a Hora
 *   Legal Brasileira (HLB) do Observatório Nacional, com variação de no máximo
 *   30 segundos. O relógio do REP-P é o do servidor (Convex); o servidor confere
 *   a diferença dele para a HLB de hora em hora (`model/hr/timeClockHoraLegal`).
 * - Item 3: o coletor (o app) mostra um relógio com horas, minutos e segundos.
 *   O app mostra a hora do servidor: o relógio do aparelho corrigido pela
 *   diferença medida numa ida e volta ao servidor (`offsetFromRoundTrip`).
 * - Itens 4 e 5: a marcação sem internet (coletor off-line) leva a hora do
 *   aparelho. Ela continua sendo a hora da marcação (é o que o AFD grava, com o
 *   indicador off-line), mas o servidor estima a hora real com o que o app
 *   manda junto (`assessOfflineClock`) e avisa o RH quando o relógio do
 *   aparelho estava errado ou foi mexido. Nada disso muda ou recusa a marcação.
 *
 * Tudo aqui é cálculo puro: o app e o servidor usam as mesmas regras.
 */

/** Variação máxima admitida para a HLB (Anexo IX, item 2). */
export const HORA_LEGAL_TOLERANCE_MS = 30_000;

// ---------------------------------------------------------------------------
// Diferença entre dois relógios por uma ida e volta
// ---------------------------------------------------------------------------

export type RoundTrip = {
  /** Relógio local antes de pedir a hora. */
  sentAt: number;
  /** Relógio local depois da resposta. */
  receivedAt: number;
  /** Hora do outro relógio na resposta. */
  remoteAt: number;
  /**
   * Resolução da hora remota: 1000 quando ela vem em segundos inteiros
   * (truncada), 0 quando vem em milissegundos.
   */
  remoteResolutionMs?: number;
};

export type OffsetReading = {
  /** Outro relógio menos o local (positivo: o local está atrasado). */
  offsetMs: number;
  /** Meia ida e volta mais meia resolução: o erro máximo da leitura. */
  uncertaintyMs: number;
};

/**
 * Diferença entre o relógio remoto e o local, supondo que a resposta foi
 * gerada no meio da ida e volta (o mesmo princípio do NTP). `null` quando a
 * leitura não faz sentido (volta antes da ida, número inválido).
 */
export function offsetFromRoundTrip(trip: RoundTrip): OffsetReading | null {
  const { sentAt, receivedAt, remoteAt } = trip;
  const resolution = trip.remoteResolutionMs ?? 0;
  if (![sentAt, receivedAt, remoteAt, resolution].every(Number.isFinite)) return null;
  const roundTrip = receivedAt - sentAt;
  if (roundTrip < 0 || resolution < 0) return null;
  return {
    offsetMs: Math.round(remoteAt + resolution / 2 - (sentAt + roundTrip / 2)),
    uncertaintyMs: Math.ceil(roundTrip / 2 + resolution / 2),
  };
}

// ---------------------------------------------------------------------------
// Aparelho ↔ servidor (app)
// ---------------------------------------------------------------------------

/**
 * Uma medição da diferença entre o servidor e o aparelho. `elapsedMs` é o
 * relógio monotônico do app (`performance.now()`) no meio da ida e volta: ele
 * não muda quando alguém acerta o relógio do aparelho, mas recomeça quando o
 * app reabre (`runtimeId` diz de qual execução do app ele é) e pode parar
 * enquanto o aparelho dorme. Por isso ele só serve como limite: o tempo real
 * decorrido nunca é menor que o monotônico.
 */
export type DeviceClockSample = OffsetReading & {
  /** Hora do servidor na resposta. */
  serverAt: number;
  /** Relógio do aparelho no meio da ida e volta. */
  measuredAt: number;
  elapsedMs: number;
  runtimeId: string;
};

/** Ida e volta mais longa que isto não vira medição (a incerteza passaria de 5 s). */
export const DEVICE_SAMPLE_MAX_ROUND_TRIP_MS = 10_000;
/** Medição mais velha que isto é trocada pela nova, mesmo menos precisa. */
export const DEVICE_SAMPLE_REFRESH_MS = 10 * 60_000;

/** Monta a medição a partir de uma ida e volta ao servidor; `null` se ela não serve. */
export function deviceClockSample(input: {
  sentAt: number;
  receivedAt: number;
  serverAt: number;
  sentElapsedMs: number;
  receivedElapsedMs: number;
  runtimeId: string;
}): DeviceClockSample | null {
  const reading = offsetFromRoundTrip({
    sentAt: input.sentAt,
    receivedAt: input.receivedAt,
    remoteAt: input.serverAt,
  });
  if (!reading) return null;
  const elapsedTrip = input.receivedElapsedMs - input.sentElapsedMs;
  // Usa o maior dos dois intervalos: se o relógio do aparelho mudou no meio da
  // ida e volta, o monotônico denuncia.
  const roundTrip = Math.max(input.receivedAt - input.sentAt, elapsedTrip);
  if (!Number.isFinite(elapsedTrip) || elapsedTrip < 0) return null;
  if (roundTrip > DEVICE_SAMPLE_MAX_ROUND_TRIP_MS) return null;
  return {
    offsetMs: reading.offsetMs,
    uncertaintyMs: Math.ceil(roundTrip / 2),
    serverAt: input.serverAt,
    measuredAt: Math.round(input.sentAt + (input.receivedAt - input.sentAt) / 2),
    elapsedMs: input.sentElapsedMs + elapsedTrip / 2,
    runtimeId: input.runtimeId,
  };
}

/**
 * Qual medição guardar. A nova vence quando é de outra execução do app,
 * quando discorda da atual (o relógio do aparelho mudou), quando não é muito
 * menos precisa ou quando a atual já está velha.
 */
export function preferClockSample(
  current: DeviceClockSample | null,
  next: DeviceClockSample
): DeviceClockSample {
  if (!current || current.runtimeId !== next.runtimeId) return next;
  if (Math.abs(next.offsetMs - current.offsetMs) > next.uncertaintyMs + current.uncertaintyMs) {
    return next;
  }
  if (next.uncertaintyMs <= Math.max(current.uncertaintyMs * 2, 1000)) return next;
  if (next.elapsedMs - current.elapsedMs > DEVICE_SAMPLE_REFRESH_MS) return next;
  return current;
}

// ---------------------------------------------------------------------------
// Marcação sem internet (servidor)
// ---------------------------------------------------------------------------

/**
 * O que o app manda junto com a marcação feita sem internet. A captura e a
 * última medição ficam guardadas na fila; o envio é preenchido na hora de
 * subir. Apps antigos não mandam nada.
 */
export type OfflineClockEvidence = {
  /** Execução do app na captura. */
  runtimeId: string;
  /** Relógio monotônico do app na captura. */
  capturedElapsedMs: number;
  /** Relógio do aparelho na hora do envio. */
  sentAt: number;
  sentElapsedMs: number;
  /** Execução do app no envio (outra = o app reabriu ou o aparelho reiniciou). */
  sentRuntimeId: string;
  /** Última medição conhecida na hora da captura (pode ser de uma execução anterior). */
  sample?: {
    offsetMs: number;
    uncertaintyMs: number;
    serverAt: number;
    elapsedMs: number;
    runtimeId: string;
  };
};

/**
 * - `ok`: o relógio do aparelho batia com o servidor (dentro da tolerância).
 * - `skewed`: o relógio do aparelho estava adiantado ou atrasado além dela.
 * - `changed`: a hora do aparelho não cabe entre a última conferência e o
 *   envio: o relógio foi mexido perto da marcação.
 * - `unverified`: não deu para conferir.
 */
export type OfflineClockStatus = "ok" | "skewed" | "changed" | "unverified";

/**
 * - `no_evidence`: o app (versão antiga) não mandou referência nenhuma.
 * - `no_reference`: sem conferência com o servidor antes da marcação; a
 *   estimativa vem só da diferença na hora do envio.
 * - `clock_changed`: o relógio do aparelho mudou entre a conferência e o
 *   envio, e só uma das duas diferenças cabe nos limites.
 * - `ambiguous`: o relógio mudou e as duas diferenças cabem nos limites.
 * - `out_of_bounds`: a hora declarada fica fora dos limites.
 */
export type OfflineClockReason =
  | "no_evidence"
  | "no_reference"
  | "clock_changed"
  | "ambiguous"
  | "out_of_bounds";

export type OfflineClockCheck = {
  status: OfflineClockStatus;
  reason: OfflineClockReason | null;
  /** Hora real estimada da marcação (hora do servidor). */
  estimatedAt: number | null;
  /** Hora do aparelho menos a estimada (positivo: aparelho adiantado). */
  deviceSkewMs: number | null;
  /** Erro máximo da estimativa, quando ela vem de uma medição. */
  uncertaintyMs: number | null;
  /** A marcação aconteceu depois disto (última conferência + monotônico). */
  earliestAt: number | null;
  /** E antes disto (chegada ao servidor − monotônico desde a captura). */
  latestAt: number;
};

function isValidEvidence(evidence: OfflineClockEvidence): boolean {
  const numbers = [evidence.capturedElapsedMs, evidence.sentAt, evidence.sentElapsedMs];
  if (evidence.sample) {
    const { offsetMs, uncertaintyMs, serverAt, elapsedMs } = evidence.sample;
    numbers.push(offsetMs, uncertaintyMs, serverAt, elapsedMs);
    if (uncertaintyMs < 0) return false;
  }
  return (
    numbers.every(Number.isFinite) &&
    evidence.runtimeId.length > 0 &&
    evidence.sentRuntimeId.length > 0
  );
}

/**
 * Estima a hora real de uma marcação feita sem internet e diz se o relógio do
 * aparelho merece confiança. Não muda a marcação: a hora declarada continua
 * sendo a hora da marcação.
 *
 * Limites (valem mesmo com o aparelho dormindo, porque o monotônico nunca
 * corre mais que o tempo real):
 * - antes: a marcação veio depois da última conferência com o servidor (e, na
 *   mesma execução do app, depois dela mais o monotônico decorrido);
 * - depois: chegou ao servidor em `receivedAt`; na mesma execução do app, a
 *   captura foi pelo menos o monotônico decorrido antes do envio.
 *
 * Estimativa: a hora do aparelho mais a diferença medida antes da marcação,
 * se a diferença no envio confirma que o relógio não mudou; sem medição, mais
 * a diferença no envio (que inclui a latência da rede).
 */
export function assessOfflineClock(input: {
  capturedAt: number;
  receivedAt: number;
  evidence?: OfflineClockEvidence | null;
  toleranceMs?: number;
}): OfflineClockCheck {
  const tolerance = input.toleranceMs ?? HORA_LEGAL_TOLERANCE_MS;
  const { capturedAt, receivedAt } = input;
  const evidence = input.evidence && isValidEvidence(input.evidence) ? input.evidence : null;
  if (!evidence) {
    return {
      status: "unverified",
      reason: "no_evidence",
      estimatedAt: null,
      deviceSkewMs: null,
      uncertaintyMs: null,
      earliestAt: null,
      latestAt: receivedAt,
    };
  }

  const sameRunSinceCapture = evidence.sentRuntimeId === evidence.runtimeId;
  const latestAt =
    receivedAt -
    (sameRunSinceCapture ? Math.max(0, evidence.sentElapsedMs - evidence.capturedElapsedMs) : 0);
  const sample = evidence.sample;
  const earliestAt = sample
    ? sample.serverAt +
      (sample.runtimeId === evidence.runtimeId
        ? Math.max(0, evidence.capturedElapsedMs - sample.elapsedMs)
        : 0)
    : null;

  const fits = (at: number) =>
    (earliestAt === null || at >= earliestAt - tolerance) && at <= latestAt + tolerance;
  const clamp = (at: number) => Math.min(latestAt, Math.max(earliestAt ?? at, at));
  const result = (
    status: OfflineClockStatus,
    reason: OfflineClockReason | null,
    estimatedAt: number | null,
    uncertaintyMs: number | null
  ): OfflineClockCheck => ({
    status,
    reason,
    estimatedAt: estimatedAt === null ? null : Math.round(estimatedAt),
    deviceSkewMs: estimatedAt === null ? null : Math.round(capturedAt - estimatedAt),
    uncertaintyMs,
    earliestAt: earliestAt === null ? null : Math.round(earliestAt),
    latestAt: Math.round(latestAt),
  });
  const bySkew = (at: number, reason: OfflineClockReason | null, uncertaintyMs: number | null) =>
    result(Math.abs(capturedAt - at) > tolerance ? "skewed" : "ok", reason, at, uncertaintyMs);

  // Diferença no envio: servidor menos aparelho, com a latência da rede somada.
  const sendOffset = receivedAt - evidence.sentAt;
  const fromSend = capturedAt + sendOffset;

  if (!sample) {
    if (!fits(fromSend)) return result("changed", "out_of_bounds", clamp(fromSend), null);
    // Sem conferência antes da marcação, um relógio adiantado ou atrasado só
    // durante a marcação passaria despercebido: só a divergência vale como
    // resultado; o "bate" fica como não conferido.
    const check = bySkew(fromSend, "no_reference", null);
    return check.status === "ok" ? { ...check, status: "unverified" } : check;
  }

  const fromSample = capturedAt + sample.offsetMs;
  const steady = Math.abs(sendOffset - sample.offsetMs) <= tolerance;
  if (steady) {
    if (!fits(fromSample)) {
      return result("changed", "out_of_bounds", clamp(fromSample), sample.uncertaintyMs);
    }
    return bySkew(fromSample, null, sample.uncertaintyMs);
  }

  // O relógio do aparelho mudou entre a conferência e o envio: antes da
  // marcação (vale a diferença do envio) ou depois (vale a da conferência).
  const sampleFits = fits(fromSample);
  const sendFits = fits(fromSend);
  if (sampleFits && !sendFits) return bySkew(fromSample, "clock_changed", sample.uncertaintyMs);
  if (sendFits && !sampleFits) return bySkew(fromSend, "clock_changed", null);
  if (sampleFits && sendFits) return result("unverified", "ambiguous", null, null);
  return result("changed", "out_of_bounds", clamp(fromSample), sample.uncertaintyMs);
}

// ---------------------------------------------------------------------------
// Rótulos (painel e app)
// ---------------------------------------------------------------------------

export const OFFLINE_CLOCK_STATUS_LABELS: Record<OfflineClockStatus, string> = {
  ok: "Relógio do aparelho conferido",
  skewed: "Relógio do aparelho divergente",
  changed: "Relógio do aparelho mexido",
  unverified: "Relógio do aparelho não conferido",
};

export const OFFLINE_CLOCK_REASON_LABELS: Record<OfflineClockReason, string> = {
  no_evidence: "versão do app sem referência de horário",
  no_reference: "sem conferência com o servidor antes da marcação",
  clock_changed: "o relógio do aparelho mudou enquanto estava sem internet",
  ambiguous: "o relógio do aparelho mudou e não dá para saber se antes ou depois da marcação",
  out_of_bounds: "a hora do aparelho não cabe entre a última conferência e o envio",
};

/** "+2 min 05 s", "−40 s": diferença de relógio para mostrar. */
export function formatClockDifference(ms: number): string {
  const sign = ms < 0 ? "−" : "+";
  const total = Math.round(Math.abs(ms) / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${sign}${hours} h ${String(minutes).padStart(2, "0")} min`;
  if (minutes > 0) return `${sign}${minutes} min ${String(seconds).padStart(2, "0")} s`;
  return `${sign}${seconds} s`;
}
