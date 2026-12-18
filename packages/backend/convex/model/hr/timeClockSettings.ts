/**
 * Ponto (RH): configuração do módulo. Cercas das obras, quem bate ponto pelo
 * app e regras da marcação. Usado por `convex/timeClock.ts`.
 *
 * Cada pessoa do ponto é um usuário do app com a permissão `ponto.registrar`;
 * cada local é uma obra cadastrada com cerca (`projects.geofence`).
 */

import { normalizePermissionOverrides, resolveRoles } from "@rlpapp/shared/auth/permissions";
import {
  describeWorkSchedule,
  workScheduleError,
  type WorkSchedule,
} from "@rlpapp/shared/rh/pontoDay";
import { missedRequestMaxAgeError } from "@rlpapp/shared/rh/missedRequests";
import { normalizeWeekdays, reminderTimeError } from "@rlpapp/shared/rh/timeClockReminders";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { hasPermission } from "../../lib/rbac";
import { clearLiveLocation, getSettings, loginOf, saveSettings } from "./timeClockDb";
import { toBrtDateKey } from "./timeClock";
import {
  getCurrentCompanySchedule,
  getCurrentUserSchedule,
  getCurrentUserSchedules,
  recordScheduleChange,
} from "./timeClockDay";
import {
  MAX_GEOFENCE_RADIUS_METERS,
  MIN_GEOFENCE_RADIUS_METERS,
} from "./timeClockPunch";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { listPersonCpfs } from "./timeClockRepFiles";
import { listNoticeTimes } from "./timeClockLocation";

type ProjectGeofence = NonNullable<Doc<"projects">["geofence"]>;

export type TimeClockWorksite = {
  projectId: Id<"projects">;
  name: string;
  address: string | null;
  status: string | null;
  geofence: ProjectGeofence | null;
};

export type SetProjectGeofenceInput = {
  projectId: Id<"projects">;
  geofence: ProjectGeofence | null;
};

export type ClockPerson = {
  userId: Id<"users">;
  name: string;
  login: string | null;
  clocksIn: boolean;
  /** Jornada própria (sem ela, vale a da empresa). */
  schedule: WorkSchedule | null;
  /** CPF (só dígitos) para os arquivos fiscais. */
  cpf: string | null;
  /** Compartilha a localização em serviço (`ponto.localizacao`). */
  sharesLocation: boolean;
  /** Quando deu ciência do aviso atual de localização em serviço. */
  locationNoticeAt: number | null;
};

export type SetClocksInInput = { userId: Id<"users">; enabled: boolean };
export type SetSharesLocationInput = { userId: Id<"users">; enabled: boolean };

export type UpdateTimeClockSettingsInput = {
  manDayCostCents?: number;
  photoRequired?: boolean;
  locationRequired?: boolean;
  duplicateWindowMinutes?: number;
  missedRequestMaxAgeDays?: number;
  schedule?: WorkSchedule;
  /** "HH:MM"; `null` desliga o lembrete. */
  entryReminderTime?: string | null;
  exitReminderTime?: string | null;
  reminderWeekdays?: number[];
};

export type SetUserScheduleInput = { userId: Id<"users">; schedule: WorkSchedule | null };

function reminderTime(value: string | null, label: string): string | null {
  if (value === null) return null;
  const error = reminderTimeError(value);
  if (error) throw ruleViolation(`${label}: ${error.toLowerCase()}`);
  return value.trim();
}

// ---------------------------------------------------------------------------
// Cercas das obras
// ---------------------------------------------------------------------------

/** Obras ativas e a cerca do ponto de cada uma (sem cerca: `geofence` nulo). */
export async function listTimeClockWorksites(ctx: QueryCtx): Promise<TimeClockWorksite[]> {
  const projects = await ctx.db.query("projects").withIndex("by_name").take(1000);
  return projects
    .filter((project) => !project.archivedAt)
    .map((project) => ({
      projectId: project._id,
      name: project.name,
      address: project.address ?? null,
      status: project.status ?? null,
      geofence: project.geofence ?? null,
    }));
}

/** Define (ou remove, com `geofence: null`) a cerca do ponto de uma obra. */
export async function setProjectTimeClockGeofence(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: SetProjectGeofenceInput
): Promise<void> {
  const project = await ctx.db.get("projects", input.projectId);
  if (!project) throw notFound("Obra não encontrada");
  if (project.archivedAt) throw ruleViolation("Obra arquivada");
  let geofence: Doc<"projects">["geofence"];
  if (input.geofence) {
    const { latitude, longitude, radiusMeters } = input.geofence;
    if (!Number.isFinite(latitude) || Math.abs(latitude) > 90) {
      throw ruleViolation("Latitude inválida");
    }
    if (!Number.isFinite(longitude) || Math.abs(longitude) > 180) {
      throw ruleViolation("Longitude inválida");
    }
    if (
      !Number.isFinite(radiusMeters) ||
      radiusMeters < MIN_GEOFENCE_RADIUS_METERS ||
      radiusMeters > MAX_GEOFENCE_RADIUS_METERS
    ) {
      throw ruleViolation(
        `Raio inválido (de ${MIN_GEOFENCE_RADIUS_METERS} a ${MAX_GEOFENCE_RADIUS_METERS} m)`
      );
    }
    geofence = { latitude, longitude, radiusMeters: Math.round(radiusMeters) };
  }
  await ctx.db.patch("projects", project._id, { geofence });
  await logAudit(ctx, user, {
    action: "update",
    tableName: "projects",
    recordId: project._id,
    entityLabel: project.name,
    details: geofence ? "Cerca do ponto definida" : "Cerca do ponto removida",
    snapshotBefore: { geofence: project.geofence },
    snapshotAfter: { geofence },
  });
}

// ---------------------------------------------------------------------------
// Quem bate ponto
// ---------------------------------------------------------------------------

/** Usuários ativos e se cada um bate ponto pelo app. */
export async function listTimeClockPeople(ctx: QueryCtx): Promise<ClockPerson[]> {
  const users = await ctx.db
    .query("users")
    .withIndex("by_active", (q) => q.eq("isActive", true))
    .take(2000);
  const schedules = await getCurrentUserSchedules(ctx);
  const cpfs = await listPersonCpfs(ctx);
  const sharing = users.filter((user) => hasPermission(user, "ponto.localizacao"));
  const noticeTimes = await listNoticeTimes(
    ctx,
    sharing.map((user) => user._id)
  );
  const people: ClockPerson[] = [];
  for (const user of users) {
    if (resolveRoles(user).includes("client")) continue;
    people.push({
      userId: user._id,
      name: user.name,
      login: loginOf(user),
      clocksIn: hasPermission(user, "ponto.registrar"),
      schedule: schedules
        ? (schedules.get(user._id) ?? null)
        : await getCurrentUserSchedule(ctx, user._id),
      cpf: cpfs.get(user._id) ?? null,
      sharesLocation:
        hasPermission(user, "ponto.registrar") && hasPermission(user, "ponto.localizacao"),
      locationNoticeAt: noticeTimes.get(user._id) ?? null,
    });
  }
  return people.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

/**
 * Libera ou retira a marcação de ponto de um usuário. Mexe só na permissão
 * `ponto.registrar` dos ajustes individuais (os demais acessos do usuário são
 * da administração, em Configurações → Usuários).
 */
export async function setUserClocksIn(
  ctx: MutationCtx,
  actor: Doc<"users">,
  input: SetClocksInInput
): Promise<void> {
  const user = await ctx.db.get("users", input.userId);
  if (!user) throw notFound("Usuário não encontrado");
  if (!user.isActive && input.enabled) throw ruleViolation("Usuário inativo");
  const before = hasPermission(user, "ponto.registrar");
  if (before === input.enabled) return;

  // Sem ponto não há serviço a acompanhar: a localização sai junto.
  const dropped = input.enabled ? ["ponto.registrar"] : ["ponto.registrar", "ponto.localizacao"];
  const grants = (user.permissionGrants ?? []).filter((item) => !dropped.includes(item));
  const denials = (user.permissionDenials ?? []).filter((item) => !dropped.includes(item));
  if (input.enabled) grants.push("ponto.registrar");
  else denials.push("ponto.registrar");
  if (!input.enabled) await clearLiveLocation(ctx, user._id);
  await ctx.db.patch(
    "users",
    user._id,
    normalizePermissionOverrides(resolveRoles(user), grants, denials)
  );
  await logAudit(ctx, actor, {
    action: "update",
    tableName: "users",
    recordId: user._id,
    entityLabel: user.name,
    details: input.enabled ? "Marcação de ponto liberada" : "Marcação de ponto retirada",
    snapshotBefore: {
      permissionGrants: user.permissionGrants,
      permissionDenials: user.permissionDenials,
    },
    snapshotAfter: { clocksIn: input.enabled },
  });
}

/**
 * Liga ou desliga a localização em serviço de uma pessoa (permissão
 * `ponto.localizacao` nos ajustes individuais). Só para quem bate ponto. Ao
 * desligar, a última posição guardada é apagada na hora. Ligar não começa a
 * compartilhar: a pessoa ainda lê o aviso e dá ciência no app.
 */
export async function setUserSharesLocation(
  ctx: MutationCtx,
  actor: Doc<"users">,
  input: SetSharesLocationInput
): Promise<void> {
  const user = await ctx.db.get("users", input.userId);
  if (!user) throw notFound("Usuário não encontrado");
  if (input.enabled && !user.isActive) throw ruleViolation("Usuário inativo");
  if (input.enabled && !hasPermission(user, "ponto.registrar")) {
    throw ruleViolation("Libere antes a marcação de ponto: a localização só vale em serviço");
  }
  const before = hasPermission(user, "ponto.localizacao");
  if (before === input.enabled) return;

  const grants = (user.permissionGrants ?? []).filter((item) => item !== "ponto.localizacao");
  const denials = (user.permissionDenials ?? []).filter((item) => item !== "ponto.localizacao");
  if (input.enabled) grants.push("ponto.localizacao");
  else await clearLiveLocation(ctx, user._id);
  await ctx.db.patch(
    "users",
    user._id,
    normalizePermissionOverrides(resolveRoles(user), grants, denials)
  );
  await logAudit(ctx, actor, {
    action: "update",
    tableName: "users",
    recordId: user._id,
    entityLabel: user.name,
    details: input.enabled
      ? "Localização em serviço ligada"
      : "Localização em serviço desligada",
    snapshotBefore: {
      permissionGrants: user.permissionGrants,
      permissionDenials: user.permissionDenials,
    },
    snapshotAfter: { sharesLocation: input.enabled },
  });
}

// ---------------------------------------------------------------------------
// Regras
// ---------------------------------------------------------------------------

export async function editTimeClockSettings(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: UpdateTimeClockSettingsInput
): Promise<void> {
  const current = await getSettings(ctx);
  const next = { ...current };
  const currentSchedule = await getCurrentCompanySchedule(ctx);
  let nextSchedule: WorkSchedule | null = null;
  if (input.manDayCostCents !== undefined) {
    if (!Number.isFinite(input.manDayCostCents) || input.manDayCostCents < 0) {
      throw ruleViolation("Custo do homem-dia inválido");
    }
    next.manDayCostCents = Math.round(input.manDayCostCents);
  }
  if (input.photoRequired !== undefined) next.photoRequired = input.photoRequired;
  if (input.locationRequired !== undefined) next.locationRequired = input.locationRequired;
  if (input.duplicateWindowMinutes !== undefined) {
    if (
      !Number.isFinite(input.duplicateWindowMinutes) ||
      input.duplicateWindowMinutes < 0 ||
      input.duplicateWindowMinutes > 60
    ) {
      throw ruleViolation("Janela de marcação repetida inválida (0 a 60 min)");
    }
    next.duplicateWindowMinutes = input.duplicateWindowMinutes;
  }
  if (input.missedRequestMaxAgeDays !== undefined) {
    const error = missedRequestMaxAgeError(input.missedRequestMaxAgeDays);
    if (error) throw ruleViolation(error);
    next.missedRequestMaxAgeDays = input.missedRequestMaxAgeDays;
  }
  if (input.schedule !== undefined) {
    const error = workScheduleError(input.schedule);
    if (error) throw ruleViolation(error);
    nextSchedule = { ...input.schedule };
  }
  if (input.entryReminderTime !== undefined) {
    next.entryReminderTime = reminderTime(input.entryReminderTime, "Lembrete de entrada");
  }
  if (input.exitReminderTime !== undefined) {
    next.exitReminderTime = reminderTime(input.exitReminderTime, "Lembrete de saída");
  }
  if (input.reminderWeekdays !== undefined) {
    next.reminderWeekdays = normalizeWeekdays(input.reminderWeekdays);
  }
  if (
    next.entryReminderTime !== null &&
    next.exitReminderTime !== null &&
    next.exitReminderTime <= next.entryReminderTime
  ) {
    throw ruleViolation("O lembrete de saída precisa ser depois do de entrada");
  }
  await saveSettings(ctx, next, user._id);
  if (nextSchedule) {
    // Vale de hoje em diante; os dias anteriores seguem com a jornada da época.
    await recordScheduleChange(ctx, {
      schedule: nextSchedule,
      effectiveFrom: toBrtDateKey(Date.now()),
      actorId: user._id,
    });
  }
  await logAudit(ctx, user, {
    action: "update",
    tableName: "clockSettings",
    recordId: "default",
    entityLabel: "Ponto",
    snapshotBefore: { ...current, schedule: currentSchedule },
    snapshotAfter: { ...next, schedule: nextSchedule ?? currentSchedule },
  });
}

/** Regras do ponto e a jornada da empresa que vale de hoje em diante. */
export async function getTimeClockSettingsView(ctx: QueryCtx) {
  return { ...(await getSettings(ctx)), schedule: await getCurrentCompanySchedule(ctx) };
}

/**
 * Define (ou remove, com `schedule: null`) a jornada própria de uma pessoa,
 * a partir de hoje. Os dias anteriores seguem lidos pela jornada da época.
 */
export async function setUserWorkSchedule(
  ctx: MutationCtx,
  actor: Doc<"users">,
  input: SetUserScheduleInput
): Promise<void> {
  const user = await ctx.db.get("users", input.userId);
  if (!user) throw notFound("Usuário não encontrado");
  const current = await getCurrentUserSchedule(ctx, user._id);
  if (input.schedule) {
    const error = workScheduleError(input.schedule);
    if (error) throw ruleViolation(error);
  } else if (!current) {
    return;
  }
  await recordScheduleChange(ctx, {
    userId: user._id,
    schedule: input.schedule,
    effectiveFrom: toBrtDateKey(Date.now()),
    actorId: actor._id,
  });
  await logAudit(ctx, actor, {
    action: "update",
    tableName: "users",
    recordId: user._id,
    entityLabel: user.name,
    details: input.schedule
      ? `Jornada do ponto: ${describeWorkSchedule(input.schedule)}`
      : "Jornada do ponto: volta à da empresa",
    snapshotBefore: { schedule: current },
    snapshotAfter: { schedule: input.schedule },
  });
}
