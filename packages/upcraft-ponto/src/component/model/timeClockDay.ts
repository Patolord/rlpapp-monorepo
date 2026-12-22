/**
 * Ponto: leitura do dia de uma pessoa (o papel de cada marcação) a partir das
 * marcações, do tratamento do RH, dos horários esquecidos informados e da
 * jornada. As regras ficam em `@upcraft/ponto/pontoDay`; aqui, só o acesso
 * a dados.
 */

import type { UserId } from "../lib/effects";
import {
  brtMinuteOfDay,
  classifyDay,
  formatMinute,
  type ClassifiedDay,
  type DayItemInput,
  type PunchSlot,
  type WorkSchedule,
} from "../../logic/pontoDay";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { MutationCtx } from "../lib/effects";
import { scheduleResolver, type ResolvedDay } from "./timeClockScheduleHistory";
import { punchClockSummary, type PunchClockSummary } from "./timeClockDeviceClock";

type Ctx = QueryCtx | MutationCtx;

// ---------------------------------------------------------------------------
// Itens do dia
// ---------------------------------------------------------------------------

type EffectiveAdjustments = Map<Id<"clockPunches">, Doc<"clockPunchAdjustments">>;

/**
 * Tratamento que vale para cada marcação: o último dela (os anteriores ficam
 * no histórico). Lido por marcação, independente do tamanho do histórico.
 */
export async function effectiveAdjustments(
  ctx: Ctx,
  punches: Doc<"clockPunches">[]
): Promise<EffectiveAdjustments> {
  const effective: EffectiveAdjustments = new Map();
  for (const punch of punches) {
    const latest = await ctx.db
      .query("clockPunchAdjustments")
      .withIndex("by_punch", (q) => q.eq("punchId", punch._id))
      .order("desc")
      .first();
    if (latest) effective.set(punch._id, latest);
  }
  return effective;
}

/** Monta a entrada da leitura do dia a partir do que está no banco. */
export function buildDayItems(
  punches: Doc<"clockPunches">[],
  effective: EffectiveAdjustments,
  requests: Doc<"clockPunchRequests">[]
): DayItemInput[] {
  const items: DayItemInput[] = [];
  for (const punch of punches) {
    const adjustment = effective.get(punch._id);
    const base = { id: punch._id, minute: brtMinuteOfDay(punch.punchedAt), source: "punch" as const };
    if (adjustment?.action === "set_aside") {
      items.push({ ...base, role: "desconsiderada", basis: "rh" });
    } else if (adjustment?.action === "set_role" && adjustment.role) {
      items.push({ ...base, role: adjustment.role, basis: "rh" });
    } else if (adjustment?.action === "clear") {
      // O RH voltou a marcação à leitura automática (sem o que a pessoa informou).
      items.push(base);
    } else if (punch.declaredRole) {
      items.push({ ...base, role: punch.declaredRole, basis: "employee" });
    } else {
      items.push(base);
    }
  }
  for (const request of requests) {
    if (request.status !== "pending" && request.status !== "approved") continue;
    items.push({
      id: request._id,
      minute: request.minute,
      source: "request",
      role: request.role,
      basis: request.status,
    });
  }
  return items;
}

export async function listDayRequests(
  ctx: Ctx,
  userId: UserId,
  date: string
): Promise<Doc<"clockPunchRequests">[]> {
  return await ctx.db
    .query("clockPunchRequests")
    .withIndex("by_user_and_date", (q) => q.eq("userId", userId).eq("date", date))
    .take(50);
}

export async function listDayAdjustments(
  ctx: Ctx,
  userId: UserId,
  date: string
): Promise<Doc<"clockPunchAdjustments">[]> {
  return await ctx.db
    .query("clockPunchAdjustments")
    .withIndex("by_user_and_date", (q) => q.eq("userId", userId).eq("date", date))
    .take(500);
}

export type LoadedDay = {
  punches: Doc<"clockPunches">[];
  requests: Doc<"clockPunchRequests">[];
  /** Histórico do tratamento no dia (para mostrar). */
  adjustments: Doc<"clockPunchAdjustments">[];
  /** Jornada do dia para a leitura (na folga, sem almoço previsto). */
  schedule: WorkSchedule;
  /** O horário da pessoa dá folga neste dia da semana. */
  dayOff: boolean;
  /** Nome do horário seguido (`null`: jornada antiga). */
  scheduleName: string | null;
  day: ClassifiedDay;
};

/**
 * Lê o dia de uma pessoa. `punches` (já carregadas, em ordem) evita reler
 * quando o chamador já as tem.
 */
export async function loadUserDay(
  ctx: Ctx,
  input: {
    userId: UserId;
    date: string;
    open: boolean;
    punches: Doc<"clockPunches">[];
    /** Jornada já resolvida (`scheduleResolver`); sem ela, é resolvida aqui. */
    schedule?: ResolvedDay;
  }
): Promise<LoadedDay> {
  const [requests, adjustments, effective, resolved] = await Promise.all([
    listDayRequests(ctx, input.userId, input.date),
    listDayAdjustments(ctx, input.userId, input.date),
    effectiveAdjustments(ctx, input.punches),
    input.schedule ?? scheduleResolver(ctx).day(input.userId, input.date),
  ]);
  const day = classifyDay({
    items: buildDayItems(input.punches, effective, requests),
    schedule: resolved.schedule,
    open: input.open,
  });
  return {
    punches: input.punches,
    requests,
    adjustments,
    schedule: resolved.schedule,
    dayOff: resolved.dayOff,
    scheduleName: resolved.scheduleName,
    day,
  };
}

/** O dia ainda está em andamento (é hoje ou depois). */
export function isOpenDate(date: string, today: string | null | undefined): boolean {
  return today !== null && today !== undefined && date >= today;
}

// ---------------------------------------------------------------------------
// Dia lido (o que o app e o painel mostram)
// ---------------------------------------------------------------------------

export type DayDetail = {
  date: string;
  open: boolean;
  /** Jornada que valia neste dia (na folga, sem almoço previsto). */
  schedule: WorkSchedule;
  /** Folga pelo horário da pessoa. */
  dayOff: boolean;
  /** Nome do horário que valia (`null`: jornada antiga). */
  scheduleName: string | null;
  status: ClassifiedDay["status"];
  items: Array<{
    id: string;
    source: "punch" | "request";
    punchId: Id<"clockPunches"> | null;
    requestId: Id<"clockPunchRequests"> | null;
    minute: number;
    timeLabel: string;
    role: ClassifiedDay["items"][number]["role"];
    basis: ClassifiedDay["items"][number]["basis"];
    geofenceStatus: Doc<"clockPunches">["geofenceStatus"] | null;
    worksiteName: string | null;
    offline: boolean;
    hasPhoto: boolean;
    flags: NonNullable<Doc<"clockPunches">["flags"]>;
    /** Sem internet: a conferência do relógio do aparelho. */
    clockCheck: PunchClockSummary | null;
  }>;
  /** Horários esquecidos deste dia que ficaram de fora ao marcar. */
  missedNotSent: number;
  issues: Array<{
    code: ClassifiedDay["issues"][number]["code"];
    severity: "action" | "info";
    slot: PunchSlot | null;
    itemId: string | null;
    message: string;
  }>;
};

/** Horários esquecidos que ficaram de fora e pertencem a `date` (dia da captura). */
export function missedNotSentOn(punches: Doc<"clockPunches">[], date: string): number {
  return punches.reduce(
    (sum, punch) => sum + ((punch.missedFor ?? punch.date) === date ? (punch.missedNotSent ?? 0) : 0),
    0
  );
}

/** `fromOtherDays`: horários deste dia que ficaram de fora em marcações do dia seguinte. */
export function toDayDetail(
  loaded: LoadedDay,
  date: string,
  open: boolean,
  fromOtherDays = 0
): DayDetail {
  const punches = new Map(loaded.punches.map((punch) => [punch._id as string, punch]));
  const requests = new Map(loaded.requests.map((request) => [request._id as string, request]));
  return {
    date,
    open,
    schedule: loaded.schedule,
    dayOff: loaded.dayOff,
    scheduleName: loaded.scheduleName,
    status: loaded.day.status,
    missedNotSent: missedNotSentOn(loaded.punches, date) + fromOtherDays,
    items: loaded.day.items.map((item) => {
      const punch = punches.get(item.id);
      const request = requests.get(item.id);
      return {
        id: item.id,
        source: item.source,
        punchId: punch?._id ?? null,
        requestId: request?._id ?? null,
        minute: item.minute,
        timeLabel: punch?.timeLabel ?? formatMinute(item.minute),
        role: item.role,
        basis: item.basis,
        geofenceStatus: punch?.geofenceStatus ?? null,
        worksiteName: punch?.projectName ?? null,
        offline: punch?.offline ?? false,
        hasPhoto: Boolean(punch?.photoStorageId),
        flags: punch?.flags ?? [],
        clockCheck: punch ? punchClockSummary(punch) : null,
      };
    }),
    issues: loaded.day.issues.map((issue) => ({
      code: issue.code,
      severity: issue.severity,
      slot: issue.slot ?? null,
      itemId: issue.itemId ?? null,
      message: issue.message,
    })),
  };
}
