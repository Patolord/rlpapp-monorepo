/**
 * Ponto (RH): painel de presença ("agora", dia e mês) e a foto de cada
 * marcação. As obras com cerca e os nomes atuais das obras vêm do app; o
 * acesso a dados fica em `timeClockDb.ts` e as regras puras, em `timeClock.ts`.
 */

import type { UserId } from "../lib/effects";
import type { Infer } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  aggregateManDays,
  assertDateKey,
  derivePosition,
  monthRange,
  type LiveStatus,
} from "./timeClock";
import { actionIssueCount, PUNCH_SLOTS, type ClassifiedDay } from "../../logic/pontoDay";
import { isOpenDate, loadUserDay } from "./timeClockDay";
import { scheduleResolver } from "./timeClockScheduleHistory";
import {
  getSettings,
  listDaysInRange,
  listPunchesForDate,
  listRequestUserIdsForDate,
  listUserDayPunches,
  type GeofencedProject,
} from "./timeClockDb";
import { findPunch } from "./timeClockIds";
import { getPerson, listClockPeople, loginOf, personName as currentName } from "./timeClockPeople";
import type {
  timeClockDayValidator,
  timeClockLiveStatusValidator,
  timeClockMonthStatsValidator,
} from "./timeClockValidators";

export type TimeClockDay = Infer<typeof timeClockDayValidator>;
export type TimeClockLiveStatus = Infer<typeof timeClockLiveStatusValidator>;
export type TimeClockMonthStats = Infer<typeof timeClockMonthStatsValidator>;

export type TimeClockMonthInput = { year: number; month: number; projectNames: ProjectName[] };

/** Nome atual de uma obra (id do app). */
export type ProjectName = { projectId: string; name: string };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Quem aparece no dia: usuários que batem ponto (ausentes inclusive) e
 * qualquer um com marcação na data (ex.: permissão retirada depois).
 */
async function dayRoster(
  ctx: QueryCtx,
  punches: Doc<"clockPunches">[]
): Promise<Map<UserId, { name: string; login: string | null }>> {
  const roster = new Map<UserId, { name: string; login: string | null }>();
  for (const person of await listClockPeople(ctx)) {
    roster.set(person.userId, { name: person.name, login: loginOf(person) });
  }
  for (const punch of punches) {
    if (roster.has(punch.userId)) continue;
    const found = await getPerson(ctx, punch.userId);
    const user = found && !found.removed ? found : null;
    roster.set(punch.userId, { name: user?.name ?? punch.personName, login: loginOf(user) });
  }
  return roster;
}

/** Nome atual da obra (as marcações guardam o nome do momento). */
function projectNameResolver(projects: GeofencedProject[]) {
  const names = new Map(projects.map((project) => [project._id, project.name]));
  return (projectId: string | undefined, fallback: string | undefined) =>
    projectId ? (names.get(projectId) ?? fallback ?? null) : null;
}

function groupByUser(punches: Doc<"clockPunches">[]) {
  const map = new Map<UserId, Doc<"clockPunches">[]>();
  for (const punch of punches) {
    const list = map.get(punch.userId) ?? [];
    list.push(punch);
    map.set(punch.userId, list);
  }
  for (const list of map.values()) list.sort((a, b) => a.punchedAt - b.punchedAt);
  return map;
}

/**
 * Leitura do dia de cada pessoa com marcação ou horário informado na data.
 * Um dia só com horário informado (sem marcação) também é lido: as posições e
 * as pendências contam, mas a pessoa não aparece como presente.
 */
async function classifyByUser(
  ctx: QueryCtx,
  byUser: Map<UserId, Doc<"clockPunches">[]>,
  date: string,
  open: boolean
): Promise<Map<UserId, ClassifiedDay>> {
  const schedule = scheduleResolver(ctx).day;
  const days = new Map<UserId, ClassifiedDay>();
  const users = new Map(byUser);
  for (const userId of await listRequestUserIdsForDate(ctx, date)) {
    if (!users.has(userId)) users.set(userId, []);
  }
  for (const [userId, punches] of users) {
    const loaded = await loadUserDay(ctx, {
      userId,
      date,
      open,
      punches,
      schedule: await schedule(userId, date),
    });
    days.set(userId, loaded.day);
  }
  return days;
}

// ---------------------------------------------------------------------------
// Presença
// ---------------------------------------------------------------------------

export async function getTimeClockDay(
  ctx: QueryCtx,
  input: { date: string; today?: string; worksites: GeofencedProject[] }
): Promise<TimeClockDay> {
  const { date, today, worksites: projects } = input;
  assertDateKey(date);
  const punches = await listPunchesForDate(ctx, date);
  const roster = await dayRoster(ctx, punches);
  const projectName = projectNameResolver(projects);
  const byUser = groupByUser(punches);
  const days = await classifyByUser(ctx, byUser, date, isOpenDate(date, today));
  // Quem só tem horário informado e não está na lista (ex.: permissão retirada).
  for (const userId of days.keys()) {
    if (roster.has(userId)) continue;
    const found = await getPerson(ctx, userId);
    const user = found && !found.removed ? found : null;
    roster.set(userId, { name: user?.name ?? "Pessoa removida", login: loginOf(user) });
  }
  const roleOf = new Map<string, { role: ClassifiedDay["items"][number]["role"]; sequence: number }>();
  for (const [userId, day] of days) {
    for (const item of day.items) {
      if (item.source !== "punch") continue;
      const sequence = (byUser.get(userId) ?? []).findIndex((punch) => punch._id === item.id);
      roleOf.set(item.id, { role: item.role, sequence });
    }
  }
  const sortedPunches = [...punches].sort(
    (a, b) => a.punchedAt - b.punchedAt || a.createdAt - b.createdAt
  );

  const byKind = { entrada: 0, almoco_saida: 0, almoco_retorno: 0, saida: 0 };
  for (const day of days.values()) {
    for (const slot of PUNCH_SLOTS) if (day.slots[slot]) byKind[slot] += 1;
  }
  let issues = 0;
  const projectStats = new Map<string, { people: Set<UserId>; punches: number }>();
  for (const punch of sortedPunches) {
    if (punch.projectId && punch.geofenceStatus === "inside") {
      const stats = projectStats.get(punch.projectId) ?? { people: new Set(), punches: 0 };
      stats.people.add(punch.userId);
      stats.punches += 1;
      projectStats.set(punch.projectId, stats);
    }
  }

  const people = Array.from(roster.entries()).map(([userId, person]) => {
    const own = byUser.get(userId) ?? [];
    const first = own[0];
    const last = own[own.length - 1];
    const onSite = own.find((punch) => punch.geofenceStatus === "inside" && punch.projectId);
    const photo = own.find((punch) => punch.photoStorageId);
    const day = days.get(userId);
    const issueCount = day ? actionIssueCount(day) : 0;
    issues += issueCount;
    return {
      userId,
      name: person.name,
      login: person.login,
      present: own.length > 0,
      firstPunchAt: first?.punchedAt ?? null,
      lastPunchAt: last?.punchedAt ?? null,
      lastKind: day?.last?.role ?? null,
      status: day?.status ?? ("absent" as const),
      issueCount,
      punchCount: own.length,
      projectId: onSite?.projectId ?? null,
      projectName: onSite ? projectName(onSite.projectId, onSite.projectName) : null,
      photoPunchId: photo?._id ?? null,
    };
  });
  people.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  const worksites = projects
    .map((project) => {
      const stats = projectStats.get(project._id);
      return {
        projectId: project._id,
        name: project.name,
        latitude: project.latitude,
        longitude: project.longitude,
        radiusMeters: project.radiusMeters,
        peopleCount: stats?.people.size ?? 0,
        punchCount: stats?.punches ?? 0,
      };
    })
    .sort((a, b) => b.peopleCount - a.peopleCount || a.name.localeCompare(b.name, "pt-BR"));

  const present = people.filter((person) => person.present).length;
  return {
    date,
    people,
    punches: sortedPunches.map((punch) => ({
      _id: punch._id,
      userId: punch.userId,
      personName: roster.get(punch.userId)?.name ?? punch.personName,
      punchedAt: punch.punchedAt,
      timeLabel: punch.timeLabel,
      sequence: roleOf.get(punch._id)?.sequence ?? 0,
      kind: roleOf.get(punch._id)?.role ?? "entrada",
      latitude: punch.latitude ?? null,
      longitude: punch.longitude ?? null,
      hasPhoto: Boolean(punch.photoStorageId),
      projectId: punch.projectId ?? null,
      projectName: projectName(punch.projectId, punch.projectName),
      geofenceStatus: punch.geofenceStatus,
      offline: punch.offline,
      flags: punch.flags ?? [],
    })),
    worksites,
    summary: {
      total: people.length,
      present,
      absent: people.length - present,
      punches: sortedPunches.length,
      byKind,
      issues,
    },
  };
}

/**
 * "Agora": onde está cada pessoa e quem está em cada obra, a partir da última
 * marcação do dia. O cliente informa a data civil (Brasília) de hoje.
 */
export async function getTimeClockLiveStatus(
  ctx: QueryCtx,
  input: { date: string; worksites: GeofencedProject[] }
): Promise<TimeClockLiveStatus> {
  const { date, worksites: projects } = input;
  assertDateKey(date);
  const punches = await listPunchesForDate(ctx, date);
  const roster = await dayRoster(ctx, punches);
  const projectName = projectNameResolver(projects);
  const byUser = groupByUser(punches);
  const days = await classifyByUser(ctx, byUser, date, true);
  const roleOf = new Map<string, ClassifiedDay["items"][number]["role"]>();
  for (const day of days.values()) {
    for (const item of day.items) if (item.source === "punch") roleOf.set(item.id, item.role);
  }

  const summary = { total: 0, onSite: 0, lunch: 0, away: 0, left: 0, absent: 0, outsideFence: 0 };
  type BoardPerson = {
    userId: UserId;
    name: string;
    status: LiveStatus;
    since: number | null;
    locationExact: boolean;
  };
  const boards = new Map<string, BoardPerson[]>();

  const people = Array.from(roster.entries()).map(([userId, person]) => {
    const own = byUser.get(userId) ?? [];
    const day = days.get(userId);
    // Só as marcações que contam (sem repetidas e desconsideradas): a última
    // delas dá o papel, o horário e o lugar mostrados.
    const counted = own.filter((punch) => {
      const role = roleOf.get(punch._id);
      return role !== "repetida" && role !== "desconsiderada";
    });
    const position = derivePosition(counted, day?.status ?? "absent");
    const last = position.last;
    const photo = [...own].reverse().find((punch) => punch.photoStorageId);

    summary.total += 1;
    if (position.status === "on_site") summary.onSite += 1;
    else if (position.status === "lunch") summary.lunch += 1;
    else if (position.status === "away") summary.away += 1;
    else if (position.status === "left") summary.left += 1;
    else summary.absent += 1;
    if (position.status !== "absent" && !position.locationExact) summary.outsideFence += 1;

    if (position.projectId && position.status !== "absent") {
      const list = boards.get(position.projectId) ?? [];
      list.push({
        userId,
        name: person.name,
        status: position.status,
        since: last?.punchedAt ?? null,
        locationExact: position.locationExact,
      });
      boards.set(position.projectId, list);
    }

    return {
      userId,
      name: person.name,
      login: person.login,
      status: position.status,
      since: last?.punchedAt ?? null,
      lastKind: last ? (roleOf.get(last._id) ?? null) : null,
      lastTimeLabel: last?.timeLabel ?? null,
      projectId: position.projectId ?? null,
      projectName: projectName(position.projectId, position.projectName),
      locationExact: position.locationExact,
      latitude: last?.latitude ?? null,
      longitude: last?.longitude ?? null,
      photoPunchId: photo?._id ?? null,
      punches: own.map((punch) => ({
        timeLabel: punch.timeLabel,
        kind: roleOf.get(punch._id) ?? "entrada",
        projectName: projectName(punch.projectId, punch.projectName),
      })),
    };
  });
  people.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  const statusRank = { on_site: 0, lunch: 1, away: 2, left: 3, absent: 4 } as const;
  const worksites = projects
    .map((project) => {
      const list = (boards.get(project._id) ?? []).sort(
        (a, b) =>
          statusRank[a.status] - statusRank[b.status] || a.name.localeCompare(b.name, "pt-BR")
      );
      return {
        projectId: project._id,
        name: project.name,
        latitude: project.latitude,
        longitude: project.longitude,
        radiusMeters: project.radiusMeters,
        onSite: list.filter((person) => person.status === "on_site").length,
        lunch: list.filter((person) => person.status === "lunch").length,
        away: list.filter((person) => person.status === "away").length,
        left: list.filter((person) => person.status === "left").length,
        people: list,
      };
    })
    .sort(
      (a, b) => b.onSite - a.onSite || b.lunch - a.lunch || a.name.localeCompare(b.name, "pt-BR")
    );

  return { date, people, worksites, summary };
}

export async function getTimeClockMonthStats(
  ctx: QueryCtx,
  input: TimeClockMonthInput
): Promise<TimeClockMonthStats> {
  const range = monthRange(input.year, input.month);
  const [settings, days] = await Promise.all([
    getSettings(ctx),
    listDaysInRange(ctx, range.from, range.to),
  ]);

  // Nomes atuais de pessoas e obras (os resumos guardam os do momento).
  const userNames = new Map<UserId, string>();
  const currentProjects = new Map(input.projectNames.map((project) => [project.projectId, project.name]));
  const projectNames = new Map<string, string>();
  for (const day of days) {
    if (!userNames.has(day.userId)) {
      userNames.set(day.userId, (await currentName(ctx, day.userId, null)) ?? day.personName);
    }
    if (day.projectId && !projectNames.has(day.projectId)) {
      projectNames.set(
        day.projectId,
        currentProjects.get(day.projectId) ?? day.projectName ?? "Obra removida"
      );
    }
  }

  const aggregate = aggregateManDays(
    days.map((day) => ({
      date: day.date,
      userId: day.userId,
      personName: userNames.get(day.userId) ?? day.personName,
      projectId: day.projectId,
      projectName: day.projectId ? projectNames.get(day.projectId) : undefined,
    }))
  );

  return {
    from: range.from,
    to: range.to,
    manDayCostCents: settings.manDayCostCents,
    totalManDays: aggregate.totalManDays,
    uniquePeople: aggregate.uniquePeople,
    uniqueWorksites: aggregate.uniqueProjects,
    byDate: aggregate.byDate,
    byPerson: aggregate.byPerson.map((row) => ({
      userId: row.userId,
      personName: row.personName,
      totalDays: row.totalDays,
      worksites: row.projects.map((item) => ({
        projectId: item.projectId ?? null,
        projectName: item.projectName ?? null,
        days: item.days,
      })),
    })),
    byWorksite: aggregate.byProject.map((row) => ({
      projectId: row.projectId ?? null,
      projectName: row.projectName ?? null,
      totalManDays: row.totalManDays,
      uniquePeople: row.uniquePeople,
      people: row.people,
    })),
  };
}

/**
 * A foto de uma marcação (id no armazenamento do app), para a rota de fotos
 * do app, que confere a permissão de quem pede a cada pedido. `null`: a
 * marcação não existe ou não tem foto.
 */
export async function punchPhotoStorageId(ctx: QueryCtx, punchId: string): Promise<string | null> {
  return (await findPunch(ctx, punchId))?.photoStorageId ?? null;
}

/** A situação da pessoa no dia (em andamento) e o minuto da última marcação lida. */
export async function readPersonNow(ctx: QueryCtx, userId: UserId, date: string) {
  const punches = await listUserDayPunches(ctx, userId, date);
  const { day } = await loadUserDay(ctx, { userId, date, open: true, punches });
  return { status: day.status, lastMinute: day.last?.minute ?? null };
}
