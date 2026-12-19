/**
 * Ponto (RH): integridade das marcações e sinais de "ponto britânico".
 *
 * - Cadeia de hashes: cada marcação nova (hash versão 2) cobre o próprio
 *   conteúdo e o hash da marcação anterior (pelo NSR). `verifyPunchChain`
 *   refaz os hashes em ordem de NSR e aponta NSR faltando (marcação ou evento
 *   da ARP apagado), hash que não confere (marcação alterada) e elo quebrado.
 *   Confere também o hash do registro "7" do AFD (o do comprovante), que tem
 *   a sua própria cadeia. Os NSR entre as marcações são dos eventos da ARP
 *   (`clockRepEvents`).
 * - Selo do mês: o NSR e o hash da última marcação da cadeia. Guardado fora
 *   do sistema (ex.: enviado ao contador ao fechar o mês), prova que nada
 *   antes dele mudou depois.
 * - Horários informados: horário esquecido é a prova mais fraca do ponto. O
 *   juiz desconsidera cartões com horários uniformes (TST, Súmula 338, III);
 *   os sinais mostram quem depende demais deles e horários repetidos.
 */

import type { UserId } from "../lib/effects";
import { afdPunchFields, afdPunchHash } from "../../logic/afd";
import type { DeclarableRole } from "../../logic/pontoDay";
import { formatMinute } from "../../logic/pontoDay";
import { normalizePunchFlags, PUNCH_FLAGS, type PunchFlag } from "../../logic/punchFlags";
import type { Infer } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { ruleViolation } from "../lib/errors";
import { monthRange, toBrtDateKey, toBrtTimeLabel } from "./timeClock";
import { afdPunchOf, listRepEventsInRange, previousPunch } from "./timeClockArp";
import { buildChainedPunchHash, buildPunchHash } from "../../logic/punch";
import { readChainEmployerId } from "./timeClockDb";
import { personName } from "./timeClockPeople";
import type {
  timeClockChainCheckValidator,
  timeClockMonthIntegrityValidator,
} from "./timeClockValidators";

export type TimeClockChainCheck = Infer<typeof timeClockChainCheckValidator>;
export type TimeClockMonthIntegrity = Infer<typeof timeClockMonthIntegrityValidator>;

// ---------------------------------------------------------------------------
// Cadeia de hashes
// ---------------------------------------------------------------------------

/** Hash que a marcação deveria ter, refeito a partir do que está gravado. */
export function expectedPunchHash(punch: Doc<"clockPunches">, employerId: string): string {
  if (punch.hashVersion === 2) {
    return buildChainedPunchHash({
      nsr: punch.nsr,
      employerId,
      personId: punch.userId,
      punchedAt: punch.punchedAt,
      capturedAt: punch.capturedAt,
      latitude: punch.latitude,
      longitude: punch.longitude,
      accuracyMeters: punch.accuracyMeters,
      photoStorageId: punch.photoStorageId,
      offline: punch.offline,
      declaredRole: punch.declaredRole,
      flags: normalizePunchFlags(punch.flags ?? []),
      prevHash: punch.prevHash ?? "",
    });
  }
  return buildPunchHash({
    nsr: punch.nsr,
    employerId,
    personId: punch.userId,
    punchedAt: punch.punchedAt,
  });
}

/** Hash do registro "7" refeito a partir do que a marcação gravou e do hash anterior. */
export function expectedAfdHash(punch: Doc<"clockPunches">, previousAfdHash: string): string {
  return afdPunchHash(afdPunchFields(afdPunchOf(punch)), previousAfdHash);
}

const DEFAULT_CHAIN_BATCH = 500;
const MAX_CHAIN_BATCH = 1000;
/** Eventos da ARP lidos num lote (bem acima do que cabe entre 1000 marcações). */
const MAX_CHAIN_EVENTS = 4000;

type ChainIssue = TimeClockChainCheck["issues"][number];

function issueFor(kind: ChainIssue["kind"], punch: Doc<"clockPunches">): ChainIssue {
  return {
    kind,
    nsr: punch.nsr,
    toNsr: null,
    personName: punch.personName,
    date: punch.date,
    timeLabel: punch.timeLabel,
  };
}

function gapIssue(fromNsr: number, toNsr: number): ChainIssue {
  return { kind: "gap", nsr: fromNsr, toNsr, personName: null, date: null, timeLabel: null };
}

/** Faixas de NSR, de `from` a `to`, que nem marcação nem evento ocupam. */
function gapsIn(used: Map<number, number>, from: number, to: number): ChainIssue[] {
  const gaps: ChainIssue[] = [];
  let start: number | null = null;
  for (let nsr = from; nsr <= to + 1; nsr += 1) {
    const missing = nsr <= to && !used.has(nsr);
    if (missing && start === null) start = nsr;
    if (!missing && start !== null) {
      gaps.push(gapIssue(start, nsr - 1));
      start = null;
    }
  }
  return gaps;
}

/**
 * Confere um lote da cadeia a partir de `fromNsr`, em ordem de NSR. O painel
 * chama de novo com `nextNsr` até ele voltar `null`.
 */
export async function verifyPunchChain(
  ctx: QueryCtx,
  input: { fromNsr: number; limit?: number }
): Promise<TimeClockChainCheck> {
  if (!Number.isInteger(input.fromNsr) || input.fromNsr < 1) {
    throw ruleViolation("NSR inicial inválido");
  }
  const limit = Math.min(
    MAX_CHAIN_BATCH,
    Math.max(1, Math.floor(input.limit ?? DEFAULT_CHAIN_BATCH))
  );
  const employerId = (await readChainEmployerId(ctx)) ?? "";
  const batch = await ctx.db
    .query("clockPunches")
    .withIndex("by_nsr", (q) => q.gte("nsr", input.fromNsr))
    .take(limit + 1);
  const hasMore = batch.length > limit;
  const rows = hasMore ? batch.slice(0, limit) : batch;
  const last = rows[rows.length - 1];

  // Fim do lote: o NSR da última marcação lida ou, no fim da cadeia, o
  // contador (quantos NSR já foram emitidos, inclusive para eventos).
  // Marcações apagadas do fim ficam abaixo do contador e viram buraco.
  const counter = hasMore
    ? null
    : await ctx.db
        .query("timeClockCounters")
        .withIndex("by_key", (q) => q.eq("key", "nsr"))
        .unique();
  const endNsr = hasMore ? last!.nsr : Math.max(counter?.value ?? 0, last?.nsr ?? 0);
  let previous = input.fromNsr > 1 ? await previousPunch(ctx, input.fromNsr) : null;
  // Os eventos desde a marcação anterior: ocupam os NSR entre as marcações.
  const events = await listRepEventsInRange(ctx, {
    afterNsr: Math.min(previous?.nsr ?? 0, input.fromNsr - 1),
    toNsr: endNsr,
    limit: MAX_CHAIN_EVENTS,
  });
  // Com eventos demais para um lote, os NSR depois do último lido não são conferidos aqui.
  const checkedUntil =
    events.length < MAX_CHAIN_EVENTS ? endNsr : Math.min(endNsr, events[events.length - 1]!.nsr);

  const issues: ChainIssue[] = [];
  const used = new Map<number, number>();
  for (const event of events) used.set(event.nsr, (used.get(event.nsr) ?? 0) + 1);
  // NSR vazio entre a marcação anterior e esta: o buraco já é apontado, e os
  // elos com a anterior não se aplicam (a de verdade foi apagada).
  const holeBefore = (nsr: number): boolean => {
    for (let candidate = (previous?.nsr ?? nsr) + 1; candidate < nsr; candidate += 1) {
      if (!used.has(candidate)) return true;
    }
    return false;
  };
  let legacy = 0;
  let afdPending = 0;
  for (const punch of rows) {
    const uses = (used.get(punch.nsr) ?? 0) + 1;
    used.set(punch.nsr, uses);
    if (uses > 1) issues.push(issueFor("duplicate_nsr", punch));
    // O índice do mês e a hora exibida são derivados do instante protegido
    // pelo hash, tanto nas marcações antigas quanto nas encadeadas.
    if (punch.date !== toBrtDateKey(punch.punchedAt) || punch.timeLabel !== toBrtTimeLabel(punch.punchedAt)) {
      issues.push(issueFor("time_mismatch", punch));
    }
    if (expectedPunchHash(punch, employerId) !== punch.hash) issues.push(issueFor("hash_mismatch", punch));
    const linked = !holeBefore(punch.nsr);
    if (punch.hashVersion === 2) {
      // Elo: aponta para o hash da marcação anterior (a de NSR menor).
      if (linked && previous && punch.prevHash !== previous.hash) issues.push(issueFor("broken_link", punch));
    } else {
      legacy += 1;
    }
    // Hash do registro "7": encadeado ao da marcação anterior, desde o NSR 1.
    if (punch.afdHash === undefined) {
      afdPending += 1;
    } else if (
      linked &&
      (!previous || previous.afdHash !== undefined) &&
      expectedAfdHash(punch, previous?.afdHash ?? "") !== punch.afdHash
    ) {
      issues.push(issueFor("afd_hash_mismatch", punch));
    }
    previous = punch;
  }

  issues.push(...gapsIn(used, input.fromNsr, checkedUntil));
  issues.sort((a, b) => a.nsr - b.nsr);

  // O próximo lote começa no NSR seguinte: cópias do último NSR que ficaram
  // além deste lote seriam puladas, então são apontadas aqui.
  if (hasMore && last) {
    const seen = new Set(rows.map((punch) => punch._id));
    const sameNsr = await ctx.db
      .query("clockPunches")
      .withIndex("by_nsr", (q) => q.eq("nsr", last.nsr))
      .take(MAX_CHAIN_BATCH);
    for (const punch of sameNsr) {
      if (!seen.has(punch._id)) issues.push(issueFor("duplicate_nsr", punch));
    }
  }
  return {
    checked: rows.length,
    legacy,
    afdPending,
    // Só os deste lote (os de antes do NSR inicial foram contados no anterior).
    events: events.filter((event) => event.nsr >= input.fromNsr && event.nsr <= checkedUntil).length,
    lastNsr: last?.nsr ?? null,
    lastHash: last?.hash ?? null,
    nextNsr: hasMore && last ? last.nsr + 1 : null,
    issues,
  };
}

// ---------------------------------------------------------------------------
// Horários informados: sinais de ponto britânico
// ---------------------------------------------------------------------------

/** A partir de quantos horários informados no mês a proporção vira sinal. */
export const INFORMED_MIN_COUNT = 4;
/** Proporção de horários informados (sobre tudo o que conta no mês) que vira sinal. */
export const INFORMED_SHARE_ALERT = 0.2;
/** Mesmo horário informado pela mesma pessoa em tantos dias vira sinal. */
export const SAME_TIME_MIN_DAYS = 3;
/** Mesmo horário incluído pelo RH para tantas pessoas no mesmo dia vira sinal. */
export const BULK_MIN_PEOPLE = 3;

export type InformedTime = {
  userId: string;
  date: string;
  role: DeclarableRole;
  minute: number;
  origin: "app_prompt" | "app_manual" | "rh";
};

export type InformedSignal = {
  kind: "informed_share" | "same_time_person" | "same_time_bulk";
  userIds: string[];
  role: DeclarableRole | null;
  minute: number | null;
  dates: string[];
  count: number;
  share: number | null;
};

/**
 * Sinais do mês: quem tem horários informados demais, o mesmo horário
 * informado em vários dias e o mesmo horário incluído pelo RH para várias
 * pessoas no mesmo dia. `punchCounts` é o número de marcações de cada pessoa.
 */
export function informedTimeSignals(
  informed: InformedTime[],
  punchCounts: Map<string, number>
): InformedSignal[] {
  const signals: InformedSignal[] = [];

  const byUser = new Map<string, InformedTime[]>();
  for (const item of informed) byUser.set(item.userId, [...(byUser.get(item.userId) ?? []), item]);

  for (const [userId, items] of byUser) {
    const punches = punchCounts.get(userId) ?? 0;
    const share = items.length / (items.length + punches);
    if (items.length >= INFORMED_MIN_COUNT && share >= INFORMED_SHARE_ALERT) {
      signals.push({
        kind: "informed_share",
        userIds: [userId],
        role: null,
        minute: null,
        dates: [...new Set(items.map((item) => item.date))].sort(),
        count: items.length,
        share,
      });
    }
    const sameTime = new Map<string, InformedTime[]>();
    for (const item of items) {
      const key = `${item.role}|${item.minute}`;
      sameTime.set(key, [...(sameTime.get(key) ?? []), item]);
    }
    for (const group of sameTime.values()) {
      const dates = [...new Set(group.map((item) => item.date))].sort();
      if (dates.length < SAME_TIME_MIN_DAYS) continue;
      signals.push({
        kind: "same_time_person",
        userIds: [userId],
        role: group[0]!.role,
        minute: group[0]!.minute,
        dates,
        count: dates.length,
        share: null,
      });
    }
  }

  const bulk = new Map<string, InformedTime[]>();
  for (const item of informed) {
    if (item.origin !== "rh") continue;
    const key = `${item.date}|${item.role}|${item.minute}`;
    bulk.set(key, [...(bulk.get(key) ?? []), item]);
  }
  for (const group of bulk.values()) {
    const userIds = [...new Set(group.map((item) => item.userId))];
    if (userIds.length < BULK_MIN_PEOPLE) continue;
    signals.push({
      kind: "same_time_bulk",
      userIds,
      role: group[0]!.role,
      minute: group[0]!.minute,
      dates: [group[0]!.date],
      count: userIds.length,
      share: null,
    });
  }

  const order = { informed_share: 0, same_time_bulk: 1, same_time_person: 2 } as const;
  return signals.sort((a, b) => order[a.kind] - order[b.kind] || b.count - a.count);
}

// ---------------------------------------------------------------------------
// Integridade do mês
// ---------------------------------------------------------------------------

/** Limite de leitura de um mês (35 pessoas × 4 marcações × 31 dias ≈ 4.300). */
const MAX_MONTH_PUNCHES = 12_000;
const MAX_MONTH_REQUESTS = 12_000;

export async function getTimeClockMonthIntegrity(
  ctx: QueryCtx,
  input: { year: number; month: number }
): Promise<TimeClockMonthIntegrity> {
  const range = monthRange(input.year, input.month);

  const head = await ctx.db.query("clockPunches").withIndex("by_nsr").order("desc").first();

  const punches = await ctx.db
    .query("clockPunches")
    .withIndex("by_date", (q) => q.gte("date", range.from).lte("date", range.to))
    .take(MAX_MONTH_PUNCHES + 1);
  if (punches.length > MAX_MONTH_PUNCHES) {
    throw ruleViolation("Marcações demais no mês para conferir de uma vez.");
  }

  // Horários informados que contam: pendentes e aprovados.
  const requests: Doc<"clockPunchRequests">[] = [];
  for (const status of ["pending", "approved"] as const) {
    requests.push(
      ...(await ctx.db
        .query("clockPunchRequests")
        .withIndex("by_status_and_date", (q) =>
          q.eq("status", status).gte("date", range.from).lte("date", range.to)
        )
        .take(MAX_MONTH_REQUESTS + 1))
    );
  }
  if (requests.length > MAX_MONTH_REQUESTS) {
    throw ruleViolation("Horários informados demais no mês para conferir de uma vez.");
  }

  const punchCounts = new Map<string, number>();
  const flagCounts = new Map<string, Map<PunchFlag, number>>();
  for (const punch of punches) {
    punchCounts.set(punch.userId, (punchCounts.get(punch.userId) ?? 0) + 1);
    if (!punch.flags?.length) continue;
    const counts = flagCounts.get(punch.userId) ?? new Map<PunchFlag, number>();
    for (const flag of punch.flags) counts.set(flag, (counts.get(flag) ?? 0) + 1);
    flagCounts.set(punch.userId, counts);
  }
  // Marcações sem internet: a conferência do relógio do aparelho. As de antes
  // da conferência (sem `clockCheck`) contam como não conferidas.
  const offlineClock = { total: 0, ok: 0, skewed: 0, changed: 0, unverified: 0 };
  const clockUnverified = new Map<string, number>();
  for (const punch of punches) {
    if (!punch.offline) continue;
    const status = punch.clockCheck?.status ?? "unverified";
    offlineClock.total += 1;
    offlineClock[status] += 1;
    if (status === "unverified") {
      clockUnverified.set(punch.userId, (clockUnverified.get(punch.userId) ?? 0) + 1);
    }
  }
  const informedCounts = new Map<string, number>();
  for (const request of requests) {
    informedCounts.set(request.userId, (informedCounts.get(request.userId) ?? 0) + 1);
  }

  // Nomes atuais (as marcações guardam o nome do momento).
  const names = new Map<string, string>();
  for (const punch of punches) if (!names.has(punch.userId)) names.set(punch.userId, punch.personName);
  for (const request of requests) {
    if (!names.has(request.userId)) names.set(request.userId, request.personName);
  }
  for (const userId of names.keys()) {
    const name = await personName(ctx, userId, null);
    if (name) names.set(userId, name);
  }

  const people = [
    ...new Set([...flagCounts.keys(), ...informedCounts.keys(), ...clockUnverified.keys()]),
  ]
    .map((userId) => {
      const punchCount = punchCounts.get(userId) ?? 0;
      const informed = informedCounts.get(userId) ?? 0;
      const counts = flagCounts.get(userId);
      return {
        userId: userId as UserId,
        personName: names.get(userId) ?? "Pessoa removida",
        punches: punchCount,
        informed,
        informedShare: informed + punchCount > 0 ? informed / (informed + punchCount) : 0,
        flags: PUNCH_FLAGS.filter((flag) => counts?.has(flag)).map((flag) => ({
          flag,
          count: counts!.get(flag)!,
        })),
        clockUnverified: clockUnverified.get(userId) ?? 0,
      };
    })
    .sort(
      (a, b) =>
        b.informedShare - a.informedShare || a.personName.localeCompare(b.personName, "pt-BR")
    );

  const signals = informedTimeSignals(
    requests.map((request) => ({
      userId: request.userId,
      date: request.date,
      role: request.role,
      minute: request.minute,
      origin: request.origin,
    })),
    punchCounts
  ).map((signal) => ({
    kind: signal.kind,
    userIds: signal.userIds as UserId[],
    personNames: signal.userIds.map((userId) => names.get(userId) ?? "Pessoa removida"),
    role: signal.role,
    timeLabel: signal.minute === null ? null : formatMinute(signal.minute),
    dates: signal.dates,
    count: signal.count,
    share: signal.share,
  }));

  return {
    from: range.from,
    to: range.to,
    chainHead: head ? { nsr: head.nsr, hash: head.hash, punchedAt: head.punchedAt } : null,
    punchCount: punches.length,
    informedCount: requests.length,
    flaggedCount: punches.filter((punch) => punch.flags?.length).length,
    offlineClock,
    people,
    signals,
  };
}
