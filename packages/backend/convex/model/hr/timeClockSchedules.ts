/**
 * Ponto (RH): horários com nome ("Horário Comercial Obra"), quem segue cada
 * um e o horário padrão da empresa. Usado por `convex/timeClockSchedules.ts`.
 *
 * Toda mudança vale de hoje em diante (`timeClockScheduleHistory.ts`): mudar
 * os horários de um horário grava uma nova semana, e mudar o horário de uma
 * pessoa (ou o padrão) grava uma nova linha. Os dias anteriores continuam
 * lidos pelo que valia na época. Um horário já usado não é apagado (ele está
 * no histórico): fica inativo.
 */

import { DEFAULT_WORK_SCHEDULE, type WorkSchedule } from "@rlpapp/shared/rh/pontoDay";
import { DEFAULT_REMINDER_WEEKDAYS } from "@rlpapp/shared/rh/timeClockReminders";
import {
  describeWeekSchedule,
  normalizeWeekSchedule,
  sameWeekSchedule,
  weekFromLegacy,
  weekScheduleError,
  workScheduleNameError,
  type WeekSchedule,
} from "@rlpapp/shared/rh/workSchedules";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { alreadyExists, notFound, ruleViolation } from "../../lib/domainErrors";
import { hasPermission } from "../../lib/rbac";
import { normalizeText } from "../kernel/text";
import { toBrtDateKey } from "./timeClock";
import { getSettings } from "./timeClockDb";
import {
  assignmentOf,
  getCurrentUserChanges,
  isWorkScheduleUsed,
  latestChange,
  listCurrentMembers,
  recordScheduleChange,
  recordWorkScheduleVersion,
} from "./timeClockScheduleHistory";

export type WorkScheduleInput = { name: string; active: boolean; days: WeekSchedule };

export type WorkScheduleRow = {
  _id: Id<"clockWorkSchedules">;
  name: string;
  kind: "weekly";
  active: boolean;
  days: WeekSchedule;
  /** Horário padrão da empresa (vale para quem não tem horário próprio). */
  isDefault: boolean;
  /** Quem bate ponto e segue este horário de hoje em diante. */
  peopleCount: number;
  updatedAt: number;
};

export type WorkSchedulesView = {
  schedules: WorkScheduleRow[];
  defaultScheduleId: Id<"clockWorkSchedules"> | null;
  /** Jornada antiga da empresa, enquanto nenhum horário for o padrão. */
  legacyCompanySchedule: WorkSchedule | null;
};

const MAX_WORK_SCHEDULES = 500;

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

/** O padrão da empresa de hoje em diante. */
async function currentDefault(ctx: QueryCtx | MutationCtx) {
  return assignmentOf(await latestChange(ctx, undefined));
}

export async function listWorkSchedules(ctx: QueryCtx): Promise<WorkSchedulesView> {
  const docs = await ctx.db.query("clockWorkSchedules").take(MAX_WORK_SCHEDULES);
  const company = await currentDefault(ctx);
  const defaultScheduleId = company.kind === "schedule" ? company.workScheduleId : null;

  // Quem bate ponto em cada horário (as mudanças são raras: uma leitura só).
  const counts = new Map<Id<"clockWorkSchedules">, number>();
  const changes = await getCurrentUserChanges(ctx);
  if (changes) {
    for (const [userId, row] of changes) {
      if (!row.workScheduleId) continue;
      const user = await ctx.db.get("users", userId);
      if (!user?.isActive || !hasPermission(user, "ponto.registrar")) continue;
      counts.set(row.workScheduleId, (counts.get(row.workScheduleId) ?? 0) + 1);
    }
  } else {
    for (const doc of docs) counts.set(doc._id, (await listCurrentMembers(ctx, doc._id)).length);
  }

  const schedules = docs
    .map((doc) => ({
      _id: doc._id,
      name: doc.name,
      kind: doc.kind,
      active: doc.active,
      days: doc.days,
      isDefault: doc._id === defaultScheduleId,
      peopleCount: counts.get(doc._id) ?? 0,
      updatedAt: doc.updatedAt,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return {
    schedules,
    defaultScheduleId,
    legacyCompanySchedule:
      company.kind === "legacy"
        ? company.schedule
        : company.kind === "default"
          ? { ...DEFAULT_WORK_SCHEDULE }
          : null,
  };
}

// ---------------------------------------------------------------------------
// Cadastro
// ---------------------------------------------------------------------------

async function validInput(
  ctx: MutationCtx,
  input: WorkScheduleInput,
  self?: Id<"clockWorkSchedules">
): Promise<{ name: string; nameNormalized: string; days: WeekSchedule }> {
  const nameError = workScheduleNameError(input.name);
  if (nameError) throw ruleViolation(nameError);
  const weekError = weekScheduleError(input.days);
  if (weekError) throw ruleViolation(weekError);
  const name = input.name.trim().replace(/\s+/g, " ");
  const nameNormalized = normalizeText(name);
  const same = await ctx.db
    .query("clockWorkSchedules")
    .withIndex("by_name_normalized", (q) => q.eq("nameNormalized", nameNormalized))
    .first();
  if (same && same._id !== self) throw alreadyExists(`Já existe o horário "${same.name}"`);
  return { name, nameNormalized, days: normalizeWeekSchedule(input.days) };
}

async function getWorkSchedule(
  ctx: QueryCtx | MutationCtx,
  id: Id<"clockWorkSchedules">
): Promise<Doc<"clockWorkSchedules">> {
  const doc = await ctx.db.get("clockWorkSchedules", id);
  if (!doc) throw notFound("Horário não encontrado");
  return doc;
}

export async function createWorkSchedule(
  ctx: MutationCtx,
  actor: Doc<"users">,
  input: WorkScheduleInput
): Promise<Id<"clockWorkSchedules">> {
  const valid = await validInput(ctx, input);
  const now = Date.now();
  const id = await ctx.db.insert("clockWorkSchedules", {
    ...valid,
    kind: "weekly",
    active: input.active,
    updatedAt: now,
    updatedByUserId: actor._id,
  });
  await recordWorkScheduleVersion(ctx, {
    workScheduleId: id,
    days: valid.days,
    effectiveFrom: toBrtDateKey(now),
    actorId: actor._id,
  });
  await logAudit(ctx, actor, {
    action: "create",
    tableName: "clockWorkSchedules",
    recordId: id,
    entityLabel: valid.name,
    details: describeWeekSchedule(valid.days),
    snapshotAfter: { ...valid, active: input.active },
  });
  return id;
}

/**
 * Edita nome, status e horários. Horários novos valem de hoje em diante. Não
 * inativa o padrão da empresa nem um horário que alguém segue.
 */
export async function updateWorkSchedule(
  ctx: MutationCtx,
  actor: Doc<"users">,
  input: WorkScheduleInput & { workScheduleId: Id<"clockWorkSchedules"> }
): Promise<void> {
  const doc = await getWorkSchedule(ctx, input.workScheduleId);
  const valid = await validInput(ctx, input, doc._id);
  if (doc.active && !input.active) await assertUnused(ctx, doc);
  const daysChanged = !sameWeekSchedule(doc.days, valid.days);
  if (!daysChanged && doc.name === valid.name && doc.active === input.active) return;
  const now = Date.now();
  await ctx.db.patch("clockWorkSchedules", doc._id, {
    ...valid,
    active: input.active,
    updatedAt: now,
    updatedByUserId: actor._id,
  });
  if (daysChanged) {
    // Vale de hoje em diante; os dias anteriores seguem com a semana da época.
    await recordWorkScheduleVersion(ctx, {
      workScheduleId: doc._id,
      days: valid.days,
      effectiveFrom: toBrtDateKey(now),
      actorId: actor._id,
    });
  }
  await logAudit(ctx, actor, {
    action: "update",
    tableName: "clockWorkSchedules",
    recordId: doc._id,
    entityLabel: valid.name,
    details: daysChanged ? `Horários: ${describeWeekSchedule(valid.days)}` : undefined,
    snapshotBefore: { name: doc.name, active: doc.active, days: doc.days },
    snapshotAfter: { name: valid.name, active: input.active, days: valid.days },
  });
}

async function assertUnused(ctx: MutationCtx, doc: Doc<"clockWorkSchedules">): Promise<void> {
  const company = await currentDefault(ctx);
  if (company.kind === "schedule" && company.workScheduleId === doc._id) {
    throw ruleViolation("Este é o horário padrão da empresa. Escolha outro padrão antes.");
  }
  const members = await listCurrentMembers(ctx, doc._id);
  if (members.length > 0) {
    throw ruleViolation(
      `${members.length} pessoa(s) seguem este horário. Mude o horário delas antes (aba Funcionários).`
    );
  }
}

/** Apaga um horário que nunca foi usado; o usado fica no histórico (inative). */
export async function removeWorkSchedule(
  ctx: MutationCtx,
  actor: Doc<"users">,
  workScheduleId: Id<"clockWorkSchedules">
): Promise<void> {
  const doc = await getWorkSchedule(ctx, workScheduleId);
  if (await isWorkScheduleUsed(ctx, doc._id)) {
    throw ruleViolation(
      "Este horário já foi usado no ponto e fica no histórico dos dias lidos por ele. Marque como inativo."
    );
  }
  const versions = await ctx.db
    .query("clockWorkScheduleVersions")
    .withIndex("by_work_schedule_and_effective_from", (q) => q.eq("workScheduleId", doc._id))
    .take(1000);
  for (const version of versions) await ctx.db.delete("clockWorkScheduleVersions", version._id);
  await ctx.db.delete("clockWorkSchedules", doc._id);
  await logAudit(ctx, actor, {
    action: "delete",
    tableName: "clockWorkSchedules",
    recordId: doc._id,
    entityLabel: doc.name,
    snapshotBefore: { name: doc.name, active: doc.active, days: doc.days },
  });
}

// ---------------------------------------------------------------------------
// Quem segue cada horário
// ---------------------------------------------------------------------------

/** Horário padrão da empresa (quem não tem horário próprio), de hoje em diante. */
export async function setDefaultWorkSchedule(
  ctx: MutationCtx,
  actor: Doc<"users">,
  workScheduleId: Id<"clockWorkSchedules">
): Promise<void> {
  const doc = await getWorkSchedule(ctx, workScheduleId);
  if (!doc.active) throw ruleViolation("Horário inativo");
  const company = await currentDefault(ctx);
  if (company.kind === "schedule" && company.workScheduleId === doc._id) return;
  await recordScheduleChange(ctx, {
    workScheduleId: doc._id,
    effectiveFrom: toBrtDateKey(Date.now()),
    actorId: actor._id,
  });
  await logAudit(ctx, actor, {
    action: "update",
    tableName: "clockScheduleChanges",
    recordId: "default",
    entityLabel: "Ponto",
    details: `Horário padrão da empresa: ${doc.name}`,
    snapshotBefore: company,
    snapshotAfter: { kind: "schedule", workScheduleId: doc._id },
  });
}

/**
 * Põe a pessoa num horário (ou, com `null`, de volta ao padrão da empresa), de
 * hoje em diante.
 */
export async function assignWorkSchedule(
  ctx: MutationCtx,
  actor: Doc<"users">,
  input: { userId: Id<"users">; workScheduleId: Id<"clockWorkSchedules"> | null }
): Promise<void> {
  const user = await ctx.db.get("users", input.userId);
  if (!user) throw notFound("Usuário não encontrado");
  const doc = input.workScheduleId ? await getWorkSchedule(ctx, input.workScheduleId) : null;
  if (doc && !doc.active) throw ruleViolation("Horário inativo");
  const current = assignmentOf(await latestChange(ctx, user._id));
  if (doc && current.kind === "schedule" && current.workScheduleId === doc._id) return;
  if (!doc && current.kind === "default") return;
  await recordScheduleChange(ctx, {
    userId: user._id,
    workScheduleId: doc?._id ?? null,
    effectiveFrom: toBrtDateKey(Date.now()),
    actorId: actor._id,
  });
  await logAudit(ctx, actor, {
    action: "update",
    tableName: "users",
    recordId: user._id,
    entityLabel: user.name,
    details: doc ? `Horário do ponto: ${doc.name}` : "Horário do ponto: volta ao padrão da empresa",
    snapshotBefore: current,
    snapshotAfter: doc ? { kind: "schedule", workScheduleId: doc._id } : { kind: "default" },
  });
}

// ---------------------------------------------------------------------------
// Migração da jornada antiga
// ---------------------------------------------------------------------------

async function uniqueName(ctx: MutationCtx, base: string): Promise<string> {
  for (let index = 1; ; index += 1) {
    const name = index === 1 ? base : `${base} ${index}`;
    const same = await ctx.db
      .query("clockWorkSchedules")
      .withIndex("by_name_normalized", (q) => q.eq("nameNormalized", normalizeText(name)))
      .first();
    if (!same) return name;
  }
}

/**
 * Converte a jornada antiga que vale hoje (a da empresa e as próprias das
 * pessoas) em horários, de hoje em diante. Os dias de trabalho são os dos
 * lembretes (Configurações; padrão segunda a sexta), os outros ficam de folga.
 * Jornadas iguais viram um horário só. As linhas antigas ficam: os dias
 * anteriores continuam lidos pela jornada da época. Idempotente.
 */
export async function migrateLegacyWorkSchedules(ctx: MutationCtx): Promise<{
  created: number;
  companyMigrated: boolean;
  peopleMigrated: number;
}> {
  const today = toBrtDateKey(Date.now());
  const settings = await getSettings(ctx);
  const workdays = settings.reminderWeekdays.length
    ? settings.reminderWeekdays
    : [...DEFAULT_REMINDER_WEEKDAYS];
  // Horários que já existem (ativos) servem para quem tem a mesma semana.
  const known = (await ctx.db.query("clockWorkSchedules").take(MAX_WORK_SCHEDULES))
    .filter((doc) => doc.active)
    .map((doc) => ({ id: doc._id, days: doc.days }));
  let created = 0;
  const scheduleFor = async (legacy: WorkSchedule, name: () => string) => {
    const days = weekFromLegacy(legacy, workdays);
    const same = known.find((item) => sameWeekSchedule(item.days, days));
    if (same) return same.id;
    const finalName = await uniqueName(ctx, name());
    const id = await ctx.db.insert("clockWorkSchedules", {
      name: finalName,
      nameNormalized: normalizeText(finalName),
      kind: "weekly",
      active: true,
      days,
      updatedAt: Date.now(),
    });
    await recordWorkScheduleVersion(ctx, { workScheduleId: id, days, effectiveFrom: today });
    known.push({ id, days });
    created += 1;
    return id;
  };

  let companyMigrated = false;
  const company = await currentDefault(ctx);
  if (company.kind !== "schedule") {
    const legacy = company.kind === "legacy" ? company.schedule : { ...DEFAULT_WORK_SCHEDULE };
    const id = await scheduleFor(legacy, () => "Horário da empresa");
    await recordScheduleChange(ctx, { workScheduleId: id, effectiveFrom: today });
    companyMigrated = true;
  }

  let peopleMigrated = 0;
  const changes = (await getCurrentUserChanges(ctx)) ?? new Map();
  const legacyPeople: Array<{ userId: Id<"users">; schedule: WorkSchedule }> = [];
  for (const [userId, row] of changes) {
    const assignment = assignmentOf(row);
    if (assignment.kind === "legacy") legacyPeople.push({ userId, schedule: assignment.schedule });
  }
  let ownCount = 0;
  for (const person of legacyPeople) {
    const id = await scheduleFor(person.schedule, () => `Jornada própria ${(ownCount += 1)}`);
    await recordScheduleChange(ctx, { userId: person.userId, workScheduleId: id, effectiveFrom: today });
    peopleMigrated += 1;
  }
  return { created, companyMigrated, peopleMigrated };
}
