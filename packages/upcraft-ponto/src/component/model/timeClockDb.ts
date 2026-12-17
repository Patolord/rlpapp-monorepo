/**
 * Acesso a dados do ponto: configurações, marcações, NSR e resumo diário.
 */

import { MISSED_REQUEST_MAX_AGE_DAYS_DEFAULT } from "../../logic/missedRequests";
import { DEFAULT_REMINDER_WEEKDAYS } from "../../logic/timeClockReminders";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { noteDayChange, type MutationCtx, type UserId } from "../lib/effects";
import { componentState } from "../lib/functions";
import { summarizeDay, toBrtDateKey } from "./timeClock";
import { isOpenDate, loadUserDay } from "./timeClockDay";

type Ctx = QueryCtx | MutationCtx;

export const DEFAULT_MAN_DAY_COST_CENTS = 15_000;
/** Janela padrão para ignorar toques repetidos ("Batida repetida (min)"). */
export const DEFAULT_DUPLICATE_WINDOW_MINUTES = 1;
/**
 * Empregador no hash da cadeia interna das marcações de uma instalação que
 * ainda não marcou nada: a primeira marcação fixa o da identificação (ou este).
 */
const DEFAULT_CHAIN_EMPLOYER_ID = "EMPREGADOR";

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

export async function getSettingsDoc(ctx: Ctx): Promise<Doc<"clockSettings"> | null> {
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

/** Grava campos do singleton de configurações, criando-o com o padrão se faltar. */
async function patchSettingsDoc(
  ctx: MutationCtx,
  fields: Partial<Omit<Doc<"clockSettings">, "_id" | "_creationTime" | "key">>
): Promise<void> {
  const doc = await getSettingsDoc(ctx);
  if (doc) {
    // `undefined` no patch apaga o campo (lembrete desligado).
    await ctx.db.patch("clockSettings", doc._id, fields);
  } else {
    await ctx.db.insert("clockSettings", {
      key: "default",
      ...toDocFields(defaultSettings()),
      updatedAt: Date.now(),
      ...fields,
    });
  }
}

export async function saveSettings(
  ctx: MutationCtx,
  settings: TimeClockSettings,
  userId: UserId | undefined
): Promise<void> {
  await patchSettingsDoc(ctx, { ...toDocFields(settings), updatedAt: Date.now(), updatedByUserId: userId });
}

export type RepIdentity = NonNullable<Doc<"clockSettings">["repIdentity"]>;

/** Identificação dos arquivos fiscais (AFD e AEJ); `null` = não configurada. */
export async function getRepIdentity(ctx: Ctx): Promise<RepIdentity | null> {
  return (await getSettingsDoc(ctx))?.repIdentity ?? null;
}

export async function saveRepIdentity(
  ctx: MutationCtx,
  identity: RepIdentity,
  userId: UserId
): Promise<void> {
  await patchSettingsDoc(ctx, { repIdentity: identity, updatedAt: Date.now(), updatedByUserId: userId });
}

/**
 * Empregador no hash da cadeia interna. Fixado na primeira vez que é lido
 * por uma marcação: o da identificação (CNPJ) ou um padrão.
 */
export async function chainEmployerId(ctx: MutationCtx): Promise<string> {
  const doc = await getSettingsDoc(ctx);
  if (doc?.chainEmployerId) return doc.chainEmployerId;
  const value = doc?.repIdentity?.employerDocument || DEFAULT_CHAIN_EMPLOYER_ID;
  await patchSettingsDoc(ctx, { chainEmployerId: value });
  return value;
}

/**
 * Empregador no hash da cadeia, para conferir (`null` antes da primeira
 * marcação). Durante a importação, o informado ao começar.
 */
export async function readChainEmployerId(ctx: Ctx): Promise<string | null> {
  const fixed = (await getSettingsDoc(ctx))?.chainEmployerId;
  if (fixed) return fixed;
  return (await componentState(ctx))?.chainEmployerId ?? null;
}

export async function setChainEmployerId(ctx: MutationCtx, value: string): Promise<void> {
  await patchSettingsDoc(ctx, { chainEmployerId: value });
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
  await patchSettingsDoc(
    ctx,
    kind === "entrada" ? { entryReminderSentOn: date } : { exitReminderSentOn: date }
  );
}

// ---------------------------------------------------------------------------
// Obras com cerca (informadas pelo app)
// ---------------------------------------------------------------------------

export type GeofencedProject = {
  /** Id da obra no app. */
  _id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
};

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
export async function listRequestUserIdsForDate(ctx: Ctx, date: string): Promise<Set<UserId>> {
  const ids = new Set<UserId>();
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
  userId: UserId,
  date: string
): Promise<Doc<"clockPunches">[]> {
  const punches = await ctx.db
    .query("clockPunches")
    .withIndex("by_user_and_date", (q) => q.eq("userId", userId).eq("date", date))
    .take(MAX_PUNCHES_PER_PERSON_DAY);
  return punches.sort((a, b) => a.punchedAt - b.punchedAt || a.createdAt - b.createdAt);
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
// Resumo diário
// ---------------------------------------------------------------------------

/**
 * Recalcula o resumo diário do usuário a partir das marcações e da leitura do
 * dia (papéis e pendências). Sem marcações, remove o resumo. Avisa o app da
 * situação nova do dia (`effects.days`): é ele quem encerra a localização em
 * serviço de quem saiu ou foi almoçar.
 */
export async function recomputeDaySummary(
  ctx: MutationCtx,
  userId: UserId,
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
  const summary = summarizeDay(punches, day);
  noteDayChange(ctx, { userId, date, status: day.status, lastKind: summary?.lastKind ?? null });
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
