/**
 * Ponto: espelho de ponto do mês de uma pessoa (Portaria MTP 671/2021,
 * art. 84). A montagem fica em `@upcraft/ponto/timeSheet`; aqui, a leitura
 * do mês pela mesma leitura do AEJ (`fiscalDayItems`), a identificação do
 * empregador e do trabalhador e a admissão e o cargo que o RH informa.
 *
 * A admissão e o cargo o RH informa no próprio espelho (`clockPersonDetails`).
 * O que ele não informou o app pode completar (ex.: do cadastro da folha com
 * o mesmo CPF do ponto) antes de mostrar ou gerar o PDF: os campos
 * `admissionFromPayroll` e `jobTitleFromPayroll` saem `false` daqui.
 */

import { resolveRepIdentity } from "../../logic/repFiles";
import { buildTimeSheet, timeSheetMissing, type TimeSheetDayInput } from "../../logic/timeSheet";
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { logAudit, type Actor, type MutationCtx, type UserId } from "../lib/effects";
import { notFound, ruleViolation } from "../lib/errors";
import { timeClockPunchRole } from "../validators";
import { assertDateKey, monthRange } from "./timeClock";
import { fiscalDayItems, getRepIdentityView } from "./timeClockRepFiles";
import { loadScheduleLookup, scheduleResolver } from "./timeClockScheduleHistory";
import { getPerson } from "./timeClockPeople";

// ---------------------------------------------------------------------------
// Forma do espelho
// ---------------------------------------------------------------------------

const nullableString = v.union(v.string(), v.null());
const nullableNumber = v.union(v.number(), v.null());
const periodValidator = v.object({ startMinute: v.number(), endMinute: v.number() });

const timeSheetDayValidator = v.object({
  date: v.string(),
  weekday: v.number(),
  dayOff: v.boolean(),
  status: v.union(
    v.literal("worked"),
    v.literal("pending"),
    v.literal("absent"),
    v.literal("day_off"),
    v.literal("open"),
    v.literal("future")
  ),
  contractual: v.union(
    v.object({ durationMinutes: v.number(), periods: v.array(periodValidator) }),
    v.null()
  ),
  original: v.array(v.object({ nsr: v.number(), at: v.number(), minute: v.number() })),
  marks: v.array(
    v.object({
      at: v.number(),
      minute: v.number(),
      kind: v.union(v.literal("E"), v.literal("S"), v.literal("D")),
      seq: v.number(),
      origin: v.union(v.literal("original"), v.literal("included")),
      nsr: nullableNumber,
      role: timeClockPunchRole,
      reason: nullableString,
      roleNote: nullableString,
    })
  ),
  workedMinutes: v.number(),
  flags: v.array(v.string()),
});

export const timeSheetViewValidator = v.object({
  /** Empregador dos arquivos fiscais (Configurar → identificação); `null` sem CNPJ e razão social. */
  employer: v.union(
    v.object({ name: v.string(), document: v.string(), cnoOrCaepf: nullableString }),
    v.null()
  ),
  worker: v.object({
    userId: v.string(),
    name: v.string(),
    cpf: nullableString,
    /** "YYYY-MM-DD". */
    admissionDate: nullableString,
    jobTitle: nullableString,
    /** Veio do cadastro da folha com o mesmo CPF (o RH não informou no ponto). */
    admissionFromPayroll: v.boolean(),
    jobTitleFromPayroll: v.boolean(),
  }),
  /** Horários (com nome) que valeram no mês. */
  scheduleNames: v.array(v.string()),
  /** O que falta para o espelho sair completo (art. 84, I e II). */
  missing: v.array(v.string()),
  sheet: v.object({
    year: v.number(),
    month: v.number(),
    from: v.string(),
    to: v.string(),
    days: v.array(timeSheetDayValidator),
    totals: v.object({
      workedMinutes: v.number(),
      contractualMinutes: v.number(),
      workedDays: v.number(),
      pendingDays: v.number(),
      absentDays: v.number(),
      includedMarks: v.number(),
      disregardedMarks: v.number(),
    }),
    weekly: v.array(v.object({ weekdays: v.array(v.number()), text: v.string() })),
  }),
});

export type TimeSheetView = Infer<typeof timeSheetViewValidator>;

// ---------------------------------------------------------------------------
// Leitura do mês
// ---------------------------------------------------------------------------

const MAX_SHEET_PUNCHES = 3000;
const MAX_SHEET_REQUESTS = 1000;
const MAX_SHEET_ADJUSTMENTS = 4000;

/** CPF do ponto da pessoa: o atual ou, sem ele, o último que valeu. */
async function personCpf(ctx: QueryCtx, userId: UserId): Promise<string | null> {
  const current = await ctx.db
    .query("clockPersonCpfs")
    .withIndex("by_user_and_through", (q) => q.eq("userId", userId).eq("through", undefined))
    .unique();
  if (current) return current.cpf;
  const latest = await ctx.db
    .query("clockPersonCpfs")
    .withIndex("by_user_and_through", (q) => q.eq("userId", userId))
    .order("desc")
    .first();
  return latest?.cpf ?? null;
}

async function personDetails(ctx: QueryCtx | MutationCtx, userId: UserId) {
  return await ctx.db
    .query("clockPersonDetails")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

async function readWorker(
  ctx: QueryCtx,
  userId: UserId,
  fallbackName: string | null
): Promise<TimeSheetView["worker"]> {
  const found = await getPerson(ctx, userId);
  const user = found && !found.removed ? found : null;
  if (!user && fallbackName === null) throw notFound("Pessoa não encontrada");
  const cpf = await personCpf(ctx, userId);
  const details = await personDetails(ctx, userId);
  return {
    userId,
    name: user?.name ?? fallbackName ?? "Pessoa removida",
    cpf,
    admissionDate: details?.admissionDate ?? null,
    jobTitle: details?.jobTitle ?? null,
    admissionFromPayroll: false,
    jobTitleFromPayroll: false,
  };
}

/**
 * O espelho de uma pessoa no mês. `today` (data de hoje em Brasília) separa
 * os dias em andamento e futuros dos que já acabaram.
 */
export async function readTimeSheet(
  ctx: QueryCtx,
  input: { userId: UserId; year: number; month: number; today: string }
): Promise<TimeSheetView> {
  const { userId } = input;
  const { from, to } = monthRange(input.year, input.month);
  assertDateKey(input.today, "Data de hoje");

  const punches = await ctx.db
    .query("clockPunches")
    .withIndex("by_user_and_date", (q) => q.eq("userId", userId).gte("date", from).lte("date", to))
    .take(MAX_SHEET_PUNCHES + 1);
  if (punches.length > MAX_SHEET_PUNCHES) throw ruleViolation("Marcações demais no mês");
  const requests = await ctx.db
    .query("clockPunchRequests")
    .withIndex("by_user_and_date", (q) => q.eq("userId", userId).gte("date", from).lte("date", to))
    .take(MAX_SHEET_REQUESTS + 1);
  if (requests.length > MAX_SHEET_REQUESTS) throw ruleViolation("Horários informados demais no mês");
  const adjustments = await ctx.db
    .query("clockPunchAdjustments")
    .withIndex("by_user_and_date", (q) => q.eq("userId", userId).gte("date", from).lte("date", to))
    .take(MAX_SHEET_ADJUSTMENTS + 1);
  if (adjustments.length > MAX_SHEET_ADJUSTMENTS) throw ruleViolation("Tratamentos do RH demais no mês");

  // Vale o último tratamento de cada marcação, como no AEJ.
  const effective = new Map<Id<"clockPunches">, Doc<"clockPunchAdjustments">>();
  for (const adjustment of adjustments) {
    const current = effective.get(adjustment.punchId);
    if (!current || adjustment._creationTime > current._creationTime) {
      effective.set(adjustment.punchId, adjustment);
    }
  }

  // A jornada de cada dia vem da mesma leitura da história que o AEJ usa.
  const scheduleOn = await loadScheduleLookup(ctx);
  if (!scheduleOn) throw ruleViolation("Histórico de horários grande demais");
  const resolver = scheduleResolver(ctx);

  const punchesByDate = new Map<string, Doc<"clockPunches">[]>();
  for (const punch of punches) punchesByDate.set(punch.date, [...(punchesByDate.get(punch.date) ?? []), punch]);
  const requestsByDate = new Map<string, Doc<"clockPunchRequests">[]>();
  for (const request of requests) {
    requestsByDate.set(request.date, [...(requestsByDate.get(request.date) ?? []), request]);
  }

  const days: TimeSheetDayInput[] = [];
  const scheduleNames = new Set<string>();
  const lastDate = to < input.today ? to : input.today;
  for (let date = from; date <= to; date = nextDate(date)) {
    const { schedule, dayOff } = scheduleOn(userId, date);
    // O nome do horário só interessa nos dias que já começaram.
    if (date <= lastDate) {
      const name = (await resolver.week(userId, date)).scheduleName;
      if (name) scheduleNames.add(name);
    }
    const dayRequests = requestsByDate.get(date) ?? [];
    const fiscal = fiscalDayItems({
      date,
      punches: punchesByDate.get(date) ?? [],
      requests: dayRequests,
      effective,
      schedule,
      open: date >= input.today,
    });
    days.push({
      date,
      dayOff,
      schedule,
      items: fiscal.items.map(({ item, source, record, adjustment }) => ({
        ...item,
        nsr: source === "punch" ? record.nsr : null,
        roleNote: adjustment?.action === "set_role" ? adjustment.reason : null,
      })),
      issues: fiscal.day.issues
        .filter((issue) => issue.severity === "action")
        .map((issue) => issue.message),
      pendingRequests: dayRequests.filter((request) => request.status === "pending").length,
    });
  }

  const sheet = buildTimeSheet({ year: input.year, month: input.month, today: input.today, days });
  const identity = resolveRepIdentity(await getRepIdentityView(ctx));
  const employer = identity.employer
    ? {
        name: identity.employer.name,
        document: identity.employer.document,
        cnoOrCaepf: identity.employer.cnoOrCaepf,
      }
    : null;
  const fallbackName = punches[0]?.personName ?? requests[0]?.personName ?? null;
  const worker = await readWorker(ctx, userId, fallbackName);
  return {
    employer,
    worker,
    scheduleNames: [...scheduleNames],
    missing: timeSheetMissing(worker, employer ? [] : identity.blocking),
    sheet,
  };
}

function nextDate(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Admissão e cargo
// ---------------------------------------------------------------------------

const MAX_JOB_TITLE_LENGTH = 120;

/** Admissão e cargo da pessoa no espelho; `null` nos dois apaga o registro. */
export async function setPersonDetails(
  ctx: MutationCtx,
  actor: Actor,
  input: { userId: UserId; admissionDate: string | null; jobTitle: string | null }
): Promise<void> {
  const user = await getPerson(ctx, input.userId);
  if (!user || user.removed) throw notFound("Usuário não encontrado");
  const admissionDate = input.admissionDate?.trim() || undefined;
  if (admissionDate) assertDateKey(admissionDate, "Data de admissão");
  const jobTitle = input.jobTitle?.replace(/\s+/g, " ").trim() || undefined;
  if (jobTitle && jobTitle.length > MAX_JOB_TITLE_LENGTH) {
    throw ruleViolation(`Cargo com até ${MAX_JOB_TITLE_LENGTH} caracteres`);
  }

  const existing = await personDetails(ctx, input.userId);
  const before = existing ? { admissionDate: existing.admissionDate, jobTitle: existing.jobTitle } : undefined;
  if (existing?.admissionDate === admissionDate && existing?.jobTitle === jobTitle) return;
  if (!existing && !admissionDate && !jobTitle) return;
  if (!admissionDate && !jobTitle) {
    await ctx.db.delete("clockPersonDetails", existing!._id);
  } else if (existing) {
    await ctx.db.patch("clockPersonDetails", existing._id, {
      admissionDate,
      jobTitle,
      updatedAt: Date.now(),
      updatedByUserId: actor.userId,
    });
  } else {
    await ctx.db.insert("clockPersonDetails", {
      userId: input.userId,
      admissionDate,
      jobTitle,
      updatedAt: Date.now(),
      updatedByUserId: actor.userId,
    });
  }
  await logAudit(ctx, actor, {
    action: "update",
    tableName: "clockPersonDetails",
    recordId: input.userId,
    entityLabel: user.name,
    details: "Admissão e cargo do espelho de ponto",
    snapshotBefore: before,
    snapshotAfter: { admissionDate, jobTitle },
  });
}
