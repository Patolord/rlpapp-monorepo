/**
 * Acesso a dados do módulo de ponto, usado pelo painel do RH
 * (`timeClockPresence.ts` e `timeClockSettings.ts`, por trás de
 * `convex/timeClock.ts`) e por `convex/timeClockPunch.ts` (marcação pelo app).
 */

import { sharesLocationWhen } from "@rlpapp/shared/rh/liveLocation";
import { MISSED_REQUEST_MAX_AGE_DAYS_DEFAULT } from "@rlpapp/shared/rh/missedRequests";
import { DEFAULT_REMINDER_WEEKDAYS } from "@rlpapp/shared/rh/timeClockReminders";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { hasPermission } from "../../lib/rbac";
import { summarizeDay, toBrtDateKey } from "./timeClock";
import { isOpenDate, loadUserDay } from "./timeClockDay";

type Ctx = QueryCtx | MutationCtx;

export const DEFAULT_MAN_DAY_COST_CENTS = 15_000;
/** Janela padrão para ignorar toques repetidos ("Batida repetida (min)"). */
export const DEFAULT_DUPLICATE_WINDOW_MINUTES = 1;

/** Limite de leitura por dia/período (bem acima do tamanho da equipe). */
const MAX_PUNCHES_PER_DAY = 4000;
const MAX_DAYS_PER_RANGE = 20_000;
/**
 * Marcações de uma pessoa num dia lidas de uma vez. Toque repetido não é mais
 * recusado (vira alerta), então o teto fica muito acima de qualquer dia real;
 * o registro recusa a marcação além dele, para a leitura do dia nunca perder
 * marcações.
 */
export const MAX_PUNCHES_PER_PERSON_DAY = 1000;

// ---------------------------------------------------------------------------
// Configurações
// ---------------------------------------------------------------------------

export type TimeClockSettings = {
  manDayCostCents: number;
  photoRequired: boolean;
  locationRequired: boolean;
  duplicateWindowMinutes: number;
  /** Até quantos dias atrás a pessoa informa um horário esquecido. */
  missedRequestMaxAgeDays: number;
  /** "HH:MM" do lembrete de entrada; `null` = desligado. */
  entryReminderTime: string | null;
  /** "HH:MM" do lembrete de saída; `null` = desligado. */
  exitReminderTime: string | null;
  /** Dias da semana dos lembretes (0 = domingo). */
  reminderWeekdays: number[];
};

export function defaultSettings(): TimeClockSettings {
  return {
    manDayCostCents: DEFAULT_MAN_DAY_COST_CENTS,
    photoRequired: false,
    locationRequired: true,
    duplicateWindowMinutes: DEFAULT_DUPLICATE_WINDOW_MINUTES,
    missedRequestMaxAgeDays: MISSED_REQUEST_MAX_AGE_DAYS_DEFAULT,
    entryReminderTime: null,
    exitReminderTime: null,
    reminderWeekdays: [...DEFAULT_REMINDER_WEEKDAYS],
  };
}

async function getSettingsDoc(ctx: Ctx): Promise<Doc<"clockSettings"> | null> {
  return await ctx.db
    .query("clockSettings")
    .withIndex("by_key", (q) => q.eq("key", "default"))
    .unique();
}

export async function getSettings(ctx: Ctx): Promise<TimeClockSettings> {
  const doc = await getSettingsDoc(ctx);
  if (!doc) return defaultSettings();
  return {
    manDayCostCents: doc.manDayCostCents,
    photoRequired: doc.photoRequired,
    locationRequired: doc.locationRequired,
    duplicateWindowMinutes: doc.duplicateWindowMinutes,
    missedRequestMaxAgeDays: doc.missedRequestMaxAgeDays ?? MISSED_REQUEST_MAX_AGE_DAYS_DEFAULT,
    entryReminderTime: doc.entryReminderTime ?? null,
    exitReminderTime: doc.exitReminderTime ?? null,
    reminderWeekdays: doc.reminderWeekdays ?? [...DEFAULT_REMINDER_WEEKDAYS],
  };
}

/** Configurações no formato do documento (`null` vira campo ausente). */
function toDocFields(settings: TimeClockSettings) {
  const { entryReminderTime, exitReminderTime, ...rest } = settings;
  return {
    ...rest,
    entryReminderTime: entryReminderTime ?? undefined,
    exitReminderTime: exitReminderTime ?? undefined,
  };
}

export async function saveSettings(
  ctx: MutationCtx,
  settings: TimeClockSettings,
  userId: Id<"users"> | undefined
): Promise<void> {
  const doc = await getSettingsDoc(ctx);
  const payload = { ...toDocFields(settings), updatedAt: Date.now(), updatedByUserId: userId };
  if (doc) {
    // `undefined` no patch apaga o campo (lembrete desligado).
    await ctx.db.patch("clockSettings", doc._id, payload);
  } else {
    await ctx.db.insert("clockSettings", { key: "default", ...payload });
  }
}

export type RepIdentity = NonNullable<Doc<"clockSettings">["repIdentity"]>;

/** Identificação dos arquivos fiscais (AFD e AEJ); `null` = não configurada. */
export async function getRepIdentity(ctx: Ctx): Promise<RepIdentity | null> {
  return (await getSettingsDoc(ctx))?.repIdentity ?? null;
}

export async function saveRepIdentity(
  ctx: MutationCtx,
  identity: RepIdentity,
  userId: Id<"users">
): Promise<void> {
  const doc = await getSettingsDoc(ctx);
  const meta = { updatedAt: Date.now(), updatedByUserId: userId };
  if (doc) {
    await ctx.db.patch("clockSettings", doc._id, { repIdentity: identity, ...meta });
  } else {
    await ctx.db.insert("clockSettings", {
      key: "default",
      ...toDocFields(defaultSettings()),
      repIdentity: identity,
      ...meta,
    });
  }
}

export type ReminderKind = "entrada" | "saida";

/** Último dia ("YYYY-MM-DD") em que cada lembrete saiu. */
export async function getReminderSentOn(ctx: Ctx): Promise<Record<ReminderKind, string | null>> {
  const doc = await getSettingsDoc(ctx);
  return {
    entrada: doc?.entryReminderSentOn ?? null,
    saida: doc?.exitReminderSentOn ?? null,
  };
}

export async function markReminderSent(
  ctx: MutationCtx,
  kind: ReminderKind,
  date: string
): Promise<void> {
  const marker =
    kind === "entrada" ? { entryReminderSentOn: date } : { exitReminderSentOn: date };
  const doc = await getSettingsDoc(ctx);
  if (doc) {
    await ctx.db.patch("clockSettings", doc._id, marker);
  } else {
    await ctx.db.insert("clockSettings", {
      key: "default",
      ...toDocFields(defaultSettings()),
      ...marker,
      updatedAt: Date.now(),
    });
  }
}

// ---------------------------------------------------------------------------
// Obras com cerca
// ---------------------------------------------------------------------------

export type GeofencedProject = {
  _id: Id<"projects">;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
};

/** Obras ativas (não arquivadas) com cerca do ponto definida. */
export async function listGeofencedProjects(ctx: Ctx): Promise<GeofencedProject[]> {
  const projects = await ctx.db.query("projects").withIndex("by_name").take(1000);
  const result: GeofencedProject[] = [];
  for (const project of projects) {
    if (project.archivedAt || !project.geofence) continue;
    result.push({
      _id: project._id,
      name: project.name,
      latitude: project.geofence.latitude,
      longitude: project.geofence.longitude,
      radiusMeters: project.geofence.radiusMeters,
    });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Quem bate ponto
// ---------------------------------------------------------------------------

/** Usuários ativos com a permissão de bater ponto pelo app. */
export async function listClockUsers(ctx: Ctx): Promise<Doc<"users">[]> {
  const users = await ctx.db
    .query("users")
    .withIndex("by_active", (q) => q.eq("isActive", true))
    .take(2000);
  return users
    .filter((user) => hasPermission(user, "ponto.registrar"))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

/** Login exibido no painel: usuário (app) ou, na falta, e-mail. */
export function loginOf(user: Doc<"users"> | null | undefined): string | null {
  return user?.username ?? user?.email ?? null;
}

// ---------------------------------------------------------------------------
// Marcações
// ---------------------------------------------------------------------------

export async function listPunchesForDate(
  ctx: Ctx,
  date: string
): Promise<Doc<"clockPunches">[]> {
  return await ctx.db
    .query("clockPunches")
    .withIndex("by_date", (q) => q.eq("date", date))
    .take(MAX_PUNCHES_PER_DAY);
}

/** Quem tem horário informado (pendente ou aprovado) na data. */
export async function listRequestUserIdsForDate(ctx: Ctx, date: string): Promise<Set<Id<"users">>> {
  const ids = new Set<Id<"users">>();
  for (const status of ["pending", "approved"] as const) {
    const requests = await ctx.db
      .query("clockPunchRequests")
      .withIndex("by_status_and_date", (q) => q.eq("status", status).eq("date", date))
      .take(MAX_PUNCHES_PER_DAY);
    for (const request of requests) ids.add(request.userId);
  }
  return ids;
}

/** Marcações do usuário no dia, em ordem cronológica. */
export async function listUserDayPunches(
  ctx: Ctx,
  userId: Id<"users">,
  date: string
): Promise<Doc<"clockPunches">[]> {
  const punches = await ctx.db
    .query("clockPunches")
    .withIndex("by_user_and_date", (q) => q.eq("userId", userId).eq("date", date))
    .take(MAX_PUNCHES_PER_PERSON_DAY);
  return punches.sort((a, b) => a.punchedAt - b.punchedAt || a._creationTime - b._creationTime);
}

export async function getPunchByClientId(
  ctx: Ctx,
  clientPunchId: string
): Promise<Doc<"clockPunches"> | null> {
  return await ctx.db
    .query("clockPunches")
    .withIndex("by_client_punch_id", (q) => q.eq("clientPunchId", clientPunchId))
    .first();
}

/** Marcação de um NSR (a cadeia de hashes liga cada uma à de NSR anterior). */
export async function getPunchByNsr(
  ctx: Ctx,
  nsr: number
): Promise<Doc<"clockPunches"> | null> {
  return await ctx.db
    .query("clockPunches")
    .withIndex("by_nsr", (q) => q.eq("nsr", nsr))
    .first();
}

export async function nextNsr(ctx: MutationCtx): Promise<number> {
  const counter = await ctx.db
    .query("timeClockCounters")
    .withIndex("by_key", (q) => q.eq("key", "nsr"))
    .unique();
  const value = (counter?.value ?? 0) + 1;
  if (counter) {
    await ctx.db.patch("timeClockCounters", counter._id, { value });
  } else {
    await ctx.db.insert("timeClockCounters", { key: "nsr", value });
  }
  return value;
}

// ---------------------------------------------------------------------------
// Localização em serviço
// ---------------------------------------------------------------------------

/** Encerra o compartilhamento de localização da pessoa: apaga a última posição. */
export async function clearLiveLocation(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  const rows = await ctx.db
    .query("clockLiveLocations")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(10);
  for (const row of rows) await ctx.db.delete("clockLiveLocations", row._id);
}

// ---------------------------------------------------------------------------
// Resumo diário
// ---------------------------------------------------------------------------

/**
 * Recalcula o resumo diário do usuário a partir das marcações e da leitura do
 * dia (papéis e pendências). Sem marcações, remove o resumo.
 */
export async function recomputeDaySummary(
  ctx: MutationCtx,
  userId: Id<"users">,
  date: string
): Promise<void> {
  const punches = await listUserDayPunches(ctx, userId, date);
  const existing = await ctx.db
    .query("clockDays")
    .withIndex("by_user_and_date", (q) => q.eq("userId", userId).eq("date", date))
    .first();
  const { day } = await loadUserDay(ctx, {
    userId,
    date,
    open: isOpenDate(date, toBrtDateKey(Date.now())),
    punches,
  });
  // Saída, almoço ou ausência hoje encerram a localização em serviço, venha a
  // marcação do app ou de um tratamento do RH.
  if (date === toBrtDateKey(Date.now()) && !sharesLocationWhen(day.status)) {
    await clearLiveLocation(ctx, userId);
  }
  const summary = summarizeDay(punches, day);
  if (!summary) {
    if (existing) await ctx.db.delete("clockDays", existing._id);
    return;
  }
  const last = punches[punches.length - 1]!;
  const payload = {
    date,
    userId,
    personName: last.personName,
    ...summary,
    updatedAt: Date.now(),
  };
  if (existing) {
    await ctx.db.replace("clockDays", existing._id, payload);
  } else {
    await ctx.db.insert("clockDays", payload);
  }
}

export async function listDaysInRange(
  ctx: Ctx,
  from: string,
  to: string
): Promise<Doc<"clockDays">[]> {
  return await ctx.db
    .query("clockDays")
    .withIndex("by_date", (q) => q.gte("date", from).lte("date", to))
    .take(MAX_DAYS_PER_RANGE);
}
