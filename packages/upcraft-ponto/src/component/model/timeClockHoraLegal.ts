/**
 * Relógio do REP-P × Hora Legal Brasileira (Portaria MTP 671/2021, Anexo IX,
 * item 2: relógio sincronizado com a HLB do Observatório Nacional, variação de
 * no máximo 30 segundos).
 *
 * O relógio do REP-P é o do servidor do Convex, mantido pela infraestrutura
 * (NTP). O sistema não o ajusta, só confere: de hora em hora (cron "ponto:
 * conferir hora legal") lê a hora do Observatório Nacional e grava a
 * diferença (`clockServerTimeChecks`). Funções do Convex não falam UDP (NTP),
 * então a leitura é por HTTP:
 *
 * 1. `on_disho`: o relógio da página "Hora Legal Brasileira" da Divisão
 *    Serviço da Hora do ON (`RelogioServidor.php`, segundos Unix). É a HLB
 *    disseminada pelo próprio ON. Só existe em HTTP (sem TLS).
 * 2. `ntp_br`: reserva, o cabeçalho `Date` do HTTPS do NTP.br (NIC.br), cujos
 *    servidores são sincronizados a relógios atômicos rastreáveis à HLB.
 *
 * As duas dão a hora em segundos inteiros: a leitura tem erro de meia ida e
 * volta mais meio segundo, folgado para a tolerância de 30 s. Como o relógio
 * do servidor não é ajustado pelo REP-P (nem por ninguém da empresa), não há
 * registro "4" (ajuste do relógio) no AFD; uma diferença acima da tolerância
 * vira aviso para o RH, que aciona o suporte.
 */

import { HORA_LEGAL_TOLERANCE_MS, offsetFromRoundTrip } from "../../logic/clockSync";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { MutationCtx } from "../lib/effects";

export type ServerTimeSource = NonNullable<Doc<"clockServerTimeChecks">["source"]>;

type SourceSpec = {
  id: ServerTimeSource;
  label: string;
  url: string;
  /** Hora remota (ms) lida da resposta; `null` = resposta sem hora. */
  read: (response: Response) => Promise<number | null>;
};

/** "1797538671" (segundos Unix, como a página do ON devolve) → ms. */
export function parseUnixSecondsBody(body: string): number | null {
  const text = body.trim();
  if (!/^\d{9,11}$/.test(text)) return null;
  return Number(text) * 1000;
}

/** Cabeçalho HTTP `Date` (RFC 9110, sempre em GMT) → ms. */
export function parseHttpDate(header: string | null): number | null {
  if (!header || !/GMT$/.test(header.trim())) return null;
  const ms = Date.parse(header);
  return Number.isFinite(ms) ? ms : null;
}

export const SERVER_TIME_SOURCES: readonly SourceSpec[] = [
  {
    id: "on_disho",
    label: "Observatório Nacional",
    url: "http://www.horalegalbrasil.mct.on.br/RelogioServidor.php",
    read: async (response) => parseUnixSecondsBody(await response.text()),
  },
  {
    id: "ntp_br",
    label: "NTP.br",
    url: "https://ntp.br/",
    read: async (response) => {
      // O corpo não interessa; descartar libera a conexão.
      await response.body?.cancel();
      return parseHttpDate(response.headers.get("date"));
    },
  },
];

/** Leituras por fonte: fica a de menor ida e volta. */
const SAMPLES_PER_SOURCE = 3;
/** Ida e volta acima disto não vale (o erro passaria de 5,5 s). */
const MAX_ROUND_TRIP_MS = 10_000;
const REQUEST_TIMEOUT_MS = 10_000;
/** Conferências seguidas sem leitura que viram aviso para o RH. */
export const SERVER_TIME_FAILURE_ALERT = 3;
/** Intervalo do cron, em minutos (o painel avisa quando a última conferência atrasa). */
export const SERVER_TIME_CHECK_INTERVAL_MINUTES = 60;
/** As conferências ficam 5 anos (prazo das ações trabalhistas, CF art. 7º, XXIX). */
export const SERVER_TIME_RETENTION_MS = 5 * 366 * 24 * 60 * 60 * 1000;
/** Linhas vencidas apagadas por conferência (o cron dá conta com folga). */
const PURGE_BATCH = 20;

export type ServerTimeReading = {
  checkedAt: number;
  status: Doc<"clockServerTimeChecks">["status"];
  source?: ServerTimeSource;
  serverOffsetMs?: number;
  uncertaintyMs?: number;
  roundTripMs?: number;
  error?: string;
};

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

type Sample = { serverOffsetMs: number; uncertaintyMs: number; roundTripMs: number; checkedAt: number };

/** Uma leitura de uma fonte: a diferença, ou o motivo da falha (nunca lança). */
async function sampleSource(
  source: SourceSpec,
  fetchFn: FetchFn,
  now: () => number
): Promise<{ sample: Sample } | { error: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const sentAt = now();
    const response = await fetchFn(source.url, { method: "GET", signal: controller.signal });
    const receivedAt = now();
    if (!response.ok) {
      await response.body?.cancel();
      return { error: `HTTP ${response.status}` };
    }
    const remoteAt = await source.read(response);
    if (remoteAt === null) return { error: "resposta sem hora" };
    const reading = offsetFromRoundTrip({ sentAt, receivedAt, remoteAt, remoteResolutionMs: 1000 });
    if (!reading) return { error: "leitura inválida" };
    const roundTripMs = receivedAt - sentAt;
    if (roundTripMs > MAX_ROUND_TRIP_MS) return { error: "resposta lenta demais" };
    return {
      sample: {
        // offsetFromRoundTrip dá remoto − local; aqui guarda-se servidor − HLB.
        serverOffsetMs: -reading.offsetMs,
        uncertaintyMs: reading.uncertaintyMs,
        roundTripMs,
        checkedAt: Math.round(sentAt + roundTripMs / 2),
      },
    };
  } catch (error) {
    if (error instanceof Error) {
      return { error: error.name === "AbortError" ? "tempo esgotado" : error.message };
    }
    return { error: "falha desconhecida" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Lê a Hora Legal (ON e, se ele falhar, NTP.br) e diz a diferença do relógio
 * deste servidor. Nunca lança: falha vira uma conferência `failed`.
 */
export async function measureServerTime(
  fetchFn: FetchFn = (url, init) => fetch(url, init),
  now: () => number = Date.now
): Promise<ServerTimeReading> {
  const errors: string[] = [];
  for (const source of SERVER_TIME_SOURCES) {
    let best: Sample | null = null;
    let lastError: string | null = null;
    for (let attempt = 0; attempt < SAMPLES_PER_SOURCE; attempt++) {
      const result = await sampleSource(source, fetchFn, now);
      if ("sample" in result) {
        if (!best || result.sample.uncertaintyMs < best.uncertaintyMs) best = result.sample;
        continue;
      }
      lastError = result.error;
      // Fonte fora do ar: não insiste nas outras tentativas.
      if (!best) break;
    }
    if (best) {
      return {
        checkedAt: best.checkedAt,
        status: Math.abs(best.serverOffsetMs) > HORA_LEGAL_TOLERANCE_MS ? "over_tolerance" : "ok",
        source: source.id,
        serverOffsetMs: best.serverOffsetMs,
        uncertaintyMs: best.uncertaintyMs,
        roundTripMs: best.roundTripMs,
        error: errors.length > 0 ? errors.join("; ").slice(0, 300) : undefined,
      };
    }
    errors.push(`${source.label}: ${lastError ?? "sem resposta"}`);
  }
  return { checkedAt: now(), status: "failed", error: errors.join("; ").slice(0, 300) };
}

/** Grava a conferência e apaga um lote das que passaram do prazo de guarda. */
export async function recordServerTimeCheck(ctx: MutationCtx, reading: ServerTimeReading) {
  await ctx.db.insert("clockServerTimeChecks", reading);
  const expired = await ctx.db
    .query("clockServerTimeChecks")
    .withIndex("by_checked_at", (q) => q.lt("checkedAt", Date.now() - SERVER_TIME_RETENTION_MS))
    .take(PURGE_BATCH);
  for (const row of expired) await ctx.db.delete("clockServerTimeChecks", row._id);
  return null;
}

/** Conferências lidas para o painel (31 dias de cron de hora em hora). */
const STATUS_WINDOW = 31 * 24;
const RECENT_ROWS = 12;

function toRow(check: Doc<"clockServerTimeChecks">) {
  return {
    checkedAt: check.checkedAt,
    status: check.status,
    source: check.source ?? null,
    serverOffsetMs: check.serverOffsetMs ?? null,
    uncertaintyMs: check.uncertaintyMs ?? null,
    error: check.error ?? null,
  };
}

/**
 * Situação do relógio do REP-P para o RH: a última conferência, a última com
 * leitura, falhas seguidas, a maior diferença dos últimos 31 dias e o aviso.
 * A query não lê o relógio: o painel compara `last.checkedAt` com a hora do
 * navegador para dizer se o cron parou.
 */
export async function getServerTimeStatus(ctx: QueryCtx) {
  const checks = await ctx.db
    .query("clockServerTimeChecks")
    .withIndex("by_checked_at")
    .order("desc")
    .take(STATUS_WINDOW);
  const failures = checks.findIndex((check) => check.status !== "failed");
  const consecutiveFailures = failures === -1 ? checks.length : failures;
  const lastMeasured = checks.find((check) => check.status !== "failed") ?? null;
  let worst: Doc<"clockServerTimeChecks"> | null = null;
  for (const check of checks) {
    if (check.serverOffsetMs === undefined) continue;
    if (!worst || Math.abs(check.serverOffsetMs) > Math.abs(worst.serverOffsetMs ?? 0)) worst = check;
  }
  const alert =
    checks.length === 0
      ? ("never" as const)
      : lastMeasured?.status === "over_tolerance"
        ? ("over_tolerance" as const)
        : consecutiveFailures >= SERVER_TIME_FAILURE_ALERT
          ? ("failing" as const)
          : null;
  return {
    toleranceMs: HORA_LEGAL_TOLERANCE_MS,
    intervalMinutes: SERVER_TIME_CHECK_INTERVAL_MINUTES,
    alert,
    consecutiveFailures,
    last: checks[0] ? toRow(checks[0]) : null,
    lastMeasured: lastMeasured ? toRow(lastMeasured) : null,
    worst: worst ? toRow(worst) : null,
    windowCount: checks.length,
    overToleranceCount: checks.filter((check) => check.status === "over_tolerance").length,
    recent: checks.slice(0, RECENT_ROWS).map(toRow),
  };
}
