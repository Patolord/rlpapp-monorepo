/**
 * Ponto: qual jornada vale para cada pessoa em cada data.
 *
 * Duas histórias, as duas por data de início (`effectiveFrom`), para os dias
 * anteriores continuarem lidos pela jornada da época:
 *
 * - quem segue qual horário (`clockScheduleChanges`): o padrão da empresa (sem
 *   `userId`) e o de cada pessoa (sem horário, volta ao padrão);
 * - a semana de cada horário (`clockWorkScheduleVersions`).
 *
 * As linhas de antes dos horários guardam a jornada antiga (`schedule`, uma só
 * para todos os dias) e continuam lidas assim: a leitura de um dia antigo não
 * muda. A conversão para a leitura do dia fica em
 * `@upcraft/ponto/workSchedules`.
 */

import type { UserId } from "../lib/effects";
import { DEFAULT_WORK_SCHEDULE, type WorkSchedule } from "../../logic/pontoDay";
import {
  legacyReadingWeek,
  readingWeek,
  scheduleForDate,
  type DaySchedule,
  type ReadingWeek,
  type WeekSchedule,
} from "../../logic/workSchedules";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { MutationCtx } from "../lib/effects";

type Ctx = QueryCtx | MutationCtx;
type ChangeRow = Doc<"clockScheduleChanges">;
type VersionRow = Doc<"clockWorkScheduleVersions">;

/** A semana que vale para alguém numa data e de onde ela vem. */
export type ResolvedWeek = {
  week: ReadingWeek;
  /** Horário seguido; `null` = jornada antiga (ou a padrão, sem nenhuma). */
  workScheduleId: Id<"clockWorkSchedules"> | null;
  /** Nome atual do horário. */
  scheduleName: string | null;
};

/** A jornada do dia para a leitura, se é folga e de qual horário ela vem. */
export type ResolvedDay = DaySchedule & {
  workScheduleId: Id<"clockWorkSchedules"> | null;
  scheduleName: string | null;
};

/** O que uma linha de `clockScheduleChanges` aponta (sem horário nem jornada: o padrão). */
export type Assignment =
  | { kind: "schedule"; workScheduleId: Id<"clockWorkSchedules"> }
  | { kind: "legacy"; schedule: WorkSchedule }
  | { kind: "default" };

export function assignmentOf(row: ChangeRow | null | undefined): Assignment {
  if (row?.workScheduleId) return { kind: "schedule", workScheduleId: row.workScheduleId };
  if (row?.schedule) return { kind: "legacy", schedule: row.schedule };
  return { kind: "default" };
}

// ---------------------------------------------------------------------------
// Leitura da história
// ---------------------------------------------------------------------------

/** Última mudança de um escopo (pessoa ou empresa) que já vale na data. */
async function changeOn(
  ctx: Ctx,
  userId: UserId | undefined,
  date: string
): Promise<ChangeRow | null> {
  return await ctx.db
    .query("clockScheduleChanges")
    .withIndex("by_user_and_effective_from", (q) =>
      q.eq("userId", userId).lte("effectiveFrom", date)
    )
    .order("desc")
    .first();
}

/** Mudança mais recente de um escopo (a que vale de hoje em diante). */
export async function latestChange(
  ctx: Ctx,
  userId: UserId | undefined
): Promise<ChangeRow | null> {
  return await ctx.db
    .query("clockScheduleChanges")
    .withIndex("by_user_and_effective_from", (q) => q.eq("userId", userId))
    .order("desc")
    .first();
}

/**
 * Mudança da empresa na data. Antes da primeira configuração vale a primeira
 * (não havia outra).
 */
async function companyChangeOn(ctx: Ctx, date: string): Promise<ChangeRow | null> {
  return (
    (await changeOn(ctx, undefined, date)) ??
    (await ctx.db
      .query("clockScheduleChanges")
      .withIndex("by_user_and_effective_from", (q) => q.eq("userId", undefined))
      .first())
  );
}

/** Semana de um horário na data (antes da primeira mudança: a primeira). */
async function versionOn(
  ctx: Ctx,
  workScheduleId: Id<"clockWorkSchedules">,
  date: string
): Promise<VersionRow | null> {
  return (
    (await ctx.db
      .query("clockWorkScheduleVersions")
      .withIndex("by_work_schedule_and_effective_from", (q) =>
        q.eq("workScheduleId", workScheduleId).lte("effectiveFrom", date)
      )
      .order("desc")
      .first()) ??
    (await ctx.db
      .query("clockWorkScheduleVersions")
      .withIndex("by_work_schedule_and_effective_from", (q) =>
        q.eq("workScheduleId", workScheduleId)
      )
      .first())
  );
}

const DEFAULT_RESOLVED: ResolvedWeek = {
  week: legacyReadingWeek(DEFAULT_WORK_SCHEDULE),
  workScheduleId: null,
  scheduleName: null,
};

/**
 * Semana e dia de cada pessoa na data (o horário dela ou o padrão da empresa),
 * com cache por chamada.
 */
export function scheduleResolver(ctx: Ctx) {
  const weeks = new Map<string, Promise<ResolvedWeek | null>>();
  const names = new Map<Id<"clockWorkSchedules">, Promise<string | null>>();

  const nameOf = (id: Id<"clockWorkSchedules">) => {
    let entry = names.get(id);
    if (!entry) {
      entry = ctx.db.get("clockWorkSchedules", id).then((doc) => doc?.name ?? null);
      names.set(id, entry);
    }
    return entry;
  };

  const fromAssignment = async (assignment: Assignment, date: string): Promise<ResolvedWeek | null> => {
    if (assignment.kind === "legacy") {
      return { week: legacyReadingWeek(assignment.schedule), workScheduleId: null, scheduleName: null };
    }
    if (assignment.kind === "default") return null;
    const key = `${assignment.workScheduleId}|${date}`;
    let entry = weeks.get(key);
    if (!entry) {
      entry = (async () => {
        const version = await versionOn(ctx, assignment.workScheduleId, date);
        const doc = version ? null : await ctx.db.get("clockWorkSchedules", assignment.workScheduleId);
        const days: WeekSchedule | null = version?.days ?? doc?.days ?? null;
        if (!days) return null;
        return {
          week: readingWeek(days),
          workScheduleId: assignment.workScheduleId,
          scheduleName: await nameOf(assignment.workScheduleId),
        };
      })();
      weeks.set(key, entry);
    }
    return await entry;
  };

  const company = new Map<string, Promise<ResolvedWeek>>();
  const companyOn = (date: string) => {
    let entry = company.get(date);
    if (!entry) {
      entry = (async () =>
        (await fromAssignment(assignmentOf(await companyChangeOn(ctx, date)), date)) ??
        DEFAULT_RESOLVED)();
      company.set(date, entry);
    }
    return entry;
  };

  const people = new Map<string, Promise<ResolvedWeek>>();
  const week = (userId: UserId, date: string): Promise<ResolvedWeek> => {
    const key = `${userId}|${date}`;
    let entry = people.get(key);
    if (!entry) {
      entry = (async () =>
        (await fromAssignment(assignmentOf(await changeOn(ctx, userId, date)), date)) ??
        (await companyOn(date)))();
      people.set(key, entry);
    }
    return entry;
  };

  const day = async (userId: UserId, date: string): Promise<ResolvedDay> => {
    const resolved = await week(userId, date);
    return {
      ...scheduleForDate(resolved.week, date),
      workScheduleId: resolved.workScheduleId,
      scheduleName: resolved.scheduleName,
    };
  };

  return { week, day, companyOn };
}

// ---------------------------------------------------------------------------
// Situação atual (de hoje em diante)
// ---------------------------------------------------------------------------

/** Até quantas mudanças a lista da equipe lê de uma vez. */
const MAX_SCHEDULE_CHANGES_SCAN = 4000;

/**
 * Linha atual de cada pessoa (as mudanças são raras: uma leitura só). Com
 * histórico grande demais, devolve `null` e o chamador lê por pessoa.
 */
export async function getCurrentUserChanges(
  ctx: Ctx
): Promise<Map<UserId, ChangeRow> | null> {
  const rows = await ctx.db.query("clockScheduleChanges").take(MAX_SCHEDULE_CHANGES_SCAN + 1);
  if (rows.length > MAX_SCHEDULE_CHANGES_SCAN) return null;
  const latest = new Map<UserId, ChangeRow>();
  for (const row of rows) {
    if (!row.userId) continue;
    const current = latest.get(row.userId);
    if (!current || row.effectiveFrom > current.effectiveFrom) latest.set(row.userId, row);
  }
  return latest;
}

/** Pessoas que seguem o horário de hoje em diante. */
export async function listCurrentMembers(
  ctx: Ctx,
  workScheduleId: Id<"clockWorkSchedules">
): Promise<UserId[]> {
  const rows = await ctx.db
    .query("clockScheduleChanges")
    .withIndex("by_work_schedule", (q) => q.eq("workScheduleId", workScheduleId))
    .take(MAX_SCHEDULE_CHANGES_SCAN);
  const members: UserId[] = [];
  for (const userId of new Set(rows.map((row) => row.userId))) {
    if (!userId) continue;
    if ((await latestChange(ctx, userId))?.workScheduleId === workScheduleId) members.push(userId);
  }
  return members;
}

/** Algum dia (passado ou futuro) foi ou é lido por este horário. */
export async function isWorkScheduleUsed(
  ctx: Ctx,
  workScheduleId: Id<"clockWorkSchedules">
): Promise<boolean> {
  const row = await ctx.db
    .query("clockScheduleChanges")
    .withIndex("by_work_schedule", (q) => q.eq("workScheduleId", workScheduleId))
    .first();
  return row !== null;
}

// ---------------------------------------------------------------------------
// Gravação
// ---------------------------------------------------------------------------

/**
 * Grava qual horário vale para a pessoa (ou, sem `userId`, o padrão da
 * empresa) a partir de `effectiveFrom` (hoje). `workScheduleId: null` numa
 * pessoa = volta ao padrão. Duas mudanças no mesmo dia: a última substitui a
 * anterior.
 */
export async function recordScheduleChange(
  ctx: MutationCtx,
  input: {
    userId?: UserId;
    workScheduleId: Id<"clockWorkSchedules"> | null;
    effectiveFrom: string;
    /** Sem autor: a migração da jornada antiga. */
    actorId?: UserId;
  }
): Promise<void> {
  const fields = {
    workScheduleId: input.workScheduleId ?? undefined,
    // A jornada antiga sai da linha de hoje, se houver.
    schedule: undefined,
    updatedAt: Date.now(),
    updatedByUserId: input.actorId,
  };
  const sameDay = await ctx.db
    .query("clockScheduleChanges")
    .withIndex("by_user_and_effective_from", (q) =>
      q.eq("userId", input.userId).eq("effectiveFrom", input.effectiveFrom)
    )
    .first();
  if (sameDay) {
    await ctx.db.patch("clockScheduleChanges", sameDay._id, fields);
  } else {
    await ctx.db.insert("clockScheduleChanges", {
      userId: input.userId,
      effectiveFrom: input.effectiveFrom,
      ...fields,
    });
  }
}

/** Grava a semana de um horário a partir de `effectiveFrom` (hoje). */
export async function recordWorkScheduleVersion(
  ctx: MutationCtx,
  input: {
    workScheduleId: Id<"clockWorkSchedules">;
    days: WeekSchedule;
    effectiveFrom: string;
    actorId?: UserId;
  }
): Promise<void> {
  const fields = { days: input.days, updatedAt: Date.now(), updatedByUserId: input.actorId };
  const sameDay = await ctx.db
    .query("clockWorkScheduleVersions")
    .withIndex("by_work_schedule_and_effective_from", (q) =>
      q.eq("workScheduleId", input.workScheduleId).eq("effectiveFrom", input.effectiveFrom)
    )
    .first();
  if (sameDay) {
    await ctx.db.patch("clockWorkScheduleVersions", sameDay._id, fields);
  } else {
    await ctx.db.insert("clockWorkScheduleVersions", {
      workScheduleId: input.workScheduleId,
      effectiveFrom: input.effectiveFrom,
      ...fields,
    });
  }
}

// ---------------------------------------------------------------------------
// Período inteiro (AEJ)
// ---------------------------------------------------------------------------

const MAX_HISTORY_ROWS = 4000;

/**
 * Lê toda a história uma vez e devolve a jornada de cada pessoa em cada data
 * (sem consultas por dia). `null` quando a história é grande demais.
 */
export async function loadScheduleLookup(
  ctx: Ctx
): Promise<((userId: UserId, date: string) => DaySchedule) | null> {
  const changes = await ctx.db.query("clockScheduleChanges").take(MAX_HISTORY_ROWS + 1);
  const versions = await ctx.db.query("clockWorkScheduleVersions").take(MAX_HISTORY_ROWS + 1);
  if (changes.length > MAX_HISTORY_ROWS || versions.length > MAX_HISTORY_ROWS) return null;
  const byEffective = <T extends { effectiveFrom: string }>(rows: T[]) =>
    [...rows].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  const sortedChanges = byEffective(changes);
  const company = sortedChanges.filter((row) => row.userId === undefined);
  const versionsBySchedule = new Map<Id<"clockWorkSchedules">, VersionRow[]>();
  for (const version of byEffective(versions)) {
    const list = versionsBySchedule.get(version.workScheduleId) ?? [];
    list.push(version);
    versionsBySchedule.set(version.workScheduleId, list);
  }
  /** Última da lista (ordenada) que já vale na data; antes de todas, a primeira. */
  const lastOn = <T extends { effectiveFrom: string }>(rows: T[], date: string): T | undefined => {
    let found = rows[0];
    for (const row of rows) {
      if (row.effectiveFrom > date) break;
      found = row;
    }
    return found;
  };
  const weekOf = (assignment: Assignment, date: string): ReadingWeek | null => {
    if (assignment.kind === "legacy") return legacyReadingWeek(assignment.schedule);
    if (assignment.kind === "default") return null;
    const version = lastOn(versionsBySchedule.get(assignment.workScheduleId) ?? [], date);
    return version ? readingWeek(version.days) : null;
  };
  return (userId, date) => {
    let own: ChangeRow | undefined;
    for (const row of sortedChanges) {
      if (row.effectiveFrom > date) break;
      if (row.userId === userId) own = row;
    }
    const week =
      weekOf(assignmentOf(own), date) ??
      weekOf(assignmentOf(lastOn(company, date)), date) ??
      DEFAULT_RESOLVED.week;
    return scheduleForDate(week, date);
  };
}
