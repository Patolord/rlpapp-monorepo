/**
 * Ponto (REP-P): leitura do AFD e manutenção da ARP. Os leiautes ficam em
 * `@upcraft/ponto/afd`; aqui, os registros de um período em ordem de NSR
 * (marcações e eventos da ARP), a lista de eventos do painel e as migrações
 * que levam o ponto de antes do REP-P para a ARP (`convex/migrations.ts`).
 *
 * O hash de cada registro "7" é o gravado na marcação; o AFD não refaz a
 * cadeia, só lê. Uma marcação sem CPF sai com zeros no CPF e aparece em
 * `withoutCpf` (aviso, não bloqueio: o registro já está na cadeia).
 */

import type { UserId } from "../lib/effects";
import {
  AFD_EMPLOYEE_OPERATION_LABELS,
  AFD_SENSITIVE_EVENT_LABELS,
  afdEmployeeRecord,
  afdEmployerRecord,
  afdPunchFields,
  afdPunchHash,
  afdPunchRecord,
  afdSensitiveEventRecord,
} from "../../logic/afd";
import { brtInstant } from "../../logic/repFiles";
import type { Infer } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { MutationCtx } from "../lib/effects";
import { ruleViolation } from "../lib/errors";
import { assertDateKey, toBrtDateKey } from "./timeClock";
import {
  afdPunchOf,
  listRepEventsInRange,
  previousPunch,
  recordEmployerIdentity,
  syncRepEmployee,
} from "./timeClockArp";
import { getRepIdentity } from "./timeClockDb";
import { listClockPeople, personName } from "./timeClockPeople";
import { fiscalCpfLookup, type MissingCpf } from "./timeClockRepFiles";
import type { repEventValidator } from "./timeClockValidators";

export const MAX_AFD_PAGE = 1000;
/**
 * Folga entre a hora gravada num registro e o `createdAt` dele, ao
 * procurar o primeiro e o último NSR de um período pela ordem de gravação.
 */
const CREATION_MARGIN_MS = 60_000;
const DAY_MS = 86_400_000;

export type AfdPage = {
  /** Registros "2", "5", "6" e "7" do período, prontos, em ordem de NSR. */
  records: string[];
  /** Último NSR lido (continue dele). */
  lastNsr: number;
  done: boolean;
  /** Pessoas com marcação no lote gravada sem CPF (sai com zeros no arquivo). */
  withoutCpf: MissingCpf[];
};

/** Menor NSR gravado a partir de um instante (marcação ou evento). */
async function firstNsrRecordedFrom(ctx: QueryCtx, instant: number): Promise<number | null> {
  const punch = await ctx.db
    .query("clockPunches")
    .withIndex("by_created_at", (q) => q.gte("createdAt", instant))
    .first();
  const event = await ctx.db
    .query("clockRepEvents")
    .withIndex("by_created_at", (q) => q.gte("createdAt", instant))
    .first();
  const candidates = [punch?.nsr, event?.nsr].filter((nsr): nsr is number => nsr !== undefined);
  return candidates.length > 0 ? Math.min(...candidates) : null;
}

/** Maior NSR de marcação com data no período. O NSR cresce na ordem de
 * gravação, então a última gravação de cada data é a de maior NSR; vale
 * também para marcações offline gravadas depois do período. */
async function lastPunchNsrInPeriod(ctx: QueryCtx, from: string, to: string): Promise<number> {
  let highest = 0;
  let before: string | undefined;
  for (;;) {
    const last = await ctx.db
      .query("clockPunches")
      .withIndex("by_date", (q) => {
        const range = q.gte("date", from);
        return before === undefined ? range.lte("date", to) : range.lt("date", before);
      })
      .order("desc")
      .first();
    if (!last) return highest;
    highest = Math.max(highest, last.nsr);
    if (last.date === from) return highest;
    before = last.date;
  }
}

/** Maior NSR de evento gravado até o fim do período. */
async function lastEventNsrUntil(ctx: QueryCtx, to: string): Promise<number> {
  const end = brtInstant(to, 0) + DAY_MS + CREATION_MARGIN_MS;
  const event = await ctx.db
    .query("clockRepEvents")
    .withIndex("by_created_at", (q) => q.lt("createdAt", end))
    .order("desc")
    .first();
  return event?.nsr ?? 0;
}

function eventRecord(event: Doc<"clockRepEvents">): string {
  switch (event.recordType) {
    case "2":
      return afdEmployerRecord({
        nsr: event.nsr,
        recordedAt: event.recordedAt,
        responsibleCpf: event.responsibleCpf ?? null,
        document: event.employerDocument,
        cnoOrCaepf: event.cnoOrCaepf ?? null,
        name: event.employerName,
        serviceLocation: event.serviceLocation ?? null,
      });
    case "5":
      return afdEmployeeRecord({
        nsr: event.nsr,
        recordedAt: event.recordedAt,
        operation: event.operation,
        cpf: event.cpf,
        name: event.name,
        responsibleCpf: event.responsibleCpf ?? null,
      });
    case "6":
      return afdSensitiveEventRecord({ nsr: event.nsr, recordedAt: event.recordedAt, code: event.eventCode });
  }
}

/**
 * Um lote do AFD: os registros com NSR depois de `afterNsr` (0 na primeira
 * chamada) até o último NSR do período. Entram as marcações com data no
 * período e os eventos gravados nele.
 */
export async function readAfdPage(
  ctx: QueryCtx,
  input: { from: string; to: string; afterNsr: number; limit?: number }
): Promise<AfdPage> {
  assertDateKey(input.from, "Data inicial");
  assertDateKey(input.to, "Data final");
  if (input.to < input.from) throw ruleViolation("Período inválido");
  if (!Number.isInteger(input.afterNsr) || input.afterNsr < 0) throw ruleViolation("NSR inválido");
  const limit = Math.max(1, Math.min(Math.floor(input.limit ?? MAX_AFD_PAGE), MAX_AFD_PAGE));

  const endNsr = Math.max(
    await lastPunchNsrInPeriod(ctx, input.from, input.to),
    await lastEventNsrUntil(ctx, input.to)
  );
  // Tudo do período foi gravado depois do começo dele (a marcação offline é
  // gravada depois de feita): a leitura começa no primeiro NSR gravado ali.
  let afterNsr = input.afterNsr;
  if (afterNsr === 0) {
    const first = await firstNsrRecordedFrom(ctx, brtInstant(input.from, 0) - CREATION_MARGIN_MS);
    afterNsr = first === null ? endNsr : first - 1;
  }
  if (endNsr <= afterNsr) return { records: [], lastNsr: afterNsr, done: true, withoutCpf: [] };

  const punches = await ctx.db
    .query("clockPunches")
    .withIndex("by_nsr", (q) => q.gt("nsr", afterNsr).lte("nsr", endNsr))
    .take(limit);
  const events = await listRepEventsInRange(ctx, { afterNsr, toNsr: endNsr, limit });
  let lastNsr = endNsr;
  if (punches.length === limit) lastNsr = Math.min(lastNsr, punches[punches.length - 1]!.nsr);
  if (events.length === limit) lastNsr = Math.min(lastNsr, events[events.length - 1]!.nsr);

  const inPeriod = (date: string) => date >= input.from && date <= input.to;
  const items: Array<{ nsr: number; record: string }> = [];
  const withoutCpf = new Map<UserId, string>();
  for (const punch of punches) {
    if (punch.nsr > lastNsr || !inPeriod(punch.date)) continue;
    if (punch.afdHash === undefined) {
      throw ruleViolation(
        "Há marcações com o hash do AFD ainda em cálculo (migração das marcações antigas). Tente de novo em alguns minutos."
      );
    }
    if (!punch.cpf) withoutCpf.set(punch.userId, punch.personName);
    items.push({ nsr: punch.nsr, record: afdPunchRecord(afdPunchOf(punch), punch.afdHash) });
  }
  for (const event of events) {
    if (event.nsr > lastNsr || !inPeriod(toBrtDateKey(event.recordedAt))) continue;
    items.push({ nsr: event.nsr, record: eventRecord(event) });
  }
  items.sort((a, b) => a.nsr - b.nsr);
  return {
    records: items.map((item) => item.record),
    lastNsr,
    done: lastNsr >= endNsr,
    withoutCpf: [...withoutCpf].map(([userId, personName]) => ({ userId, personName })),
  };
}

// ---------------------------------------------------------------------------
// Eventos da ARP no painel
// ---------------------------------------------------------------------------

export type RepEventView = Infer<typeof repEventValidator>;

/** Os eventos mais recentes da ARP (registros "2", "5" e "6"). */
export async function listRecentRepEvents(ctx: QueryCtx, limit: number): Promise<RepEventView[]> {
  const events = await ctx.db
    .query("clockRepEvents")
    .withIndex("by_nsr")
    .order("desc")
    .take(Math.max(1, Math.min(Math.floor(limit), 200)));
  const names = new Map<UserId, string | null>();
  const nameOf = async (userId: UserId | undefined) => {
    if (!userId) return null;
    if (!names.has(userId)) names.set(userId, await personName(ctx, userId, null));
    return names.get(userId) ?? null;
  };
  const views: RepEventView[] = [];
  for (const event of events) {
    const base = {
      nsr: event.nsr,
      recordType: event.recordType,
      recordedAt: event.recordedAt,
      actorName: await nameOf(event.actorUserId),
    };
    if (event.recordType === "2") {
      views.push({ ...base, label: "Identificação do empregador", subject: event.employerName, note: null });
    } else if (event.recordType === "5") {
      views.push({ ...base, label: AFD_EMPLOYEE_OPERATION_LABELS[event.operation], subject: event.name, note: null });
    } else {
      views.push({
        ...base,
        label: AFD_SENSITIVE_EVENT_LABELS[event.eventCode],
        subject: null,
        note: event.note ?? null,
      });
    }
  }
  return views;
}

// ---------------------------------------------------------------------------
// Migração para o REP-P
// ---------------------------------------------------------------------------

/**
 * Grava na ARP o estado de hoje: o registro "2" do empregador (se já
 * configurado) e a inclusão ("5") de quem bate ponto e tem CPF. Idempotente:
 * só grava o que falta. Os NSR saem depois das marcações que já existem.
 */
export async function recordInitialRepState(
  ctx: MutationCtx
): Promise<{ employer: boolean; people: number }> {
  const identity = await getRepIdentity(ctx);
  const employer = identity ? await recordEmployerIdentity(ctx, null, identity) : false;
  const before = await ctx.db.query("clockRepEvents").withIndex("by_nsr").order("desc").first();
  for (const person of await listClockPeople(ctx)) await syncRepEmployee(ctx, null, person.userId);
  const after = await ctx.db.query("clockRepEvents").withIndex("by_nsr").order("desc").first();
  const people =
    after && after.nsr !== before?.nsr
      ? (
          await listRepEventsInRange(ctx, { afterNsr: before?.nsr ?? 0, toNsr: after.nsr, limit: 5000 })
        ).filter((event) => event.recordType === "5").length
      : 0;
  return { employer, people };
}

const BACKFILL_BATCH = 200;

/**
 * Completa o hash do registro "7" das marcações que ainda não o têm, em
 * ordem de NSR, a partir de `afterNsr`. As de antes do REP-P recebem o CPF
 * que o AFD já usava (o histórico de `clockPersonCpfs`) e a hora da gravação
 * (`createdAt`, o `_creationTime` original): só acrescenta campos, nada gravado muda. As feitas
 * durante a migração já têm CPF e hora e só ganham o hash. Devolve onde
 * continuar (`null` = acabou).
 */
export async function backfillPunchAfdHashes(
  ctx: MutationCtx,
  afterNsr: number
): Promise<{ filled: number; nextAfterNsr: number | null }> {
  const punches = await ctx.db
    .query("clockPunches")
    .withIndex("by_nsr", (q) => q.gt("nsr", afterNsr))
    .take(BACKFILL_BATCH);
  const legacy = punches.filter((punch) => punch.recordedAt === undefined);
  const cpfOf = await fiscalCpfLookup(
    ctx,
    legacy.map((punch) => punch.userId)
  );
  let previousHash = afterNsr > 0 ? ((await previousPunch(ctx, afterNsr + 1))?.afdHash ?? null) : "";
  let filled = 0;
  for (const punch of punches) {
    if (punch.afdHash !== undefined) {
      previousHash = punch.afdHash;
      continue;
    }
    if (previousHash === null) {
      throw ruleViolation(`A marcação anterior ao NSR ${punch.nsr} está sem hash. Rode a migração desde o começo.`);
    }
    const fields =
      punch.recordedAt === undefined
        ? { cpf: cpfOf(punch) ?? undefined, recordedAt: punch.createdAt }
        : { cpf: punch.cpf, recordedAt: punch.recordedAt };
    const afdHash = afdPunchHash(
      afdPunchFields({ ...afdPunchOf(punch), cpf: fields.cpf ?? null, recordedAt: fields.recordedAt }),
      previousHash
    );
    await ctx.db.patch("clockPunches", punch._id, { ...fields, afdHash });
    previousHash = afdHash;
    filled += 1;
  }
  const last = punches[punches.length - 1];
  return { filled, nextAfterNsr: punches.length === BACKFILL_BATCH && last ? last.nsr : null };
}
