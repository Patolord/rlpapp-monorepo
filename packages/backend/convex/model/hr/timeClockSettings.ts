/**
 * Ponto (RH): o que é do app no módulo. Cercas das obras (`projects.geofence`),
 * quem bate ponto (a permissão `ponto.registrar` dos usuários) e a
 * localização em serviço (`ponto.localizacao`). O CPF vem da ficha do
 * funcionário (`employeePonto.ts`). O resto (regras, horários, marcações) é
 * do componente REP-P (`model/hr/ponto.ts`).
 */

import { normalizePermissionOverrides, resolveRoles } from "@rlpapp/shared/auth/permissions";
import { MAX_GEOFENCE_RADIUS_METERS, MIN_GEOFENCE_RADIUS_METERS } from "@upcraft/ponto/punch";
import type { WorkSchedule } from "@upcraft/ponto/pontoDay";
import { components } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { hasPermission } from "../../lib/rbac";
import {
  type GeofenceSuggestion,
  overlappingWorksites,
  suggestGeofence,
} from "./geofenceSuggestions";
import { linkedEmployee, pushEmployeeToPonto } from "./employeePonto";
import { clearLiveLocation, loginOf, syncClockPerson } from "./ponto";
import { listNoticeTimes } from "./timeClockLocation";

type ProjectGeofence = NonNullable<Doc<"projects">["geofence"]>;

export type TimeClockWorksite = {
  projectId: Id<"projects">;
  name: string;
  address: string | null;
  status: string | null;
  geofence: ProjectGeofence | null;
  /** Cerca sugerida pela posição da obra, para uma pessoa conferir. */
  suggestion: GeofenceSuggestion | null;
  /** Outras obras com cerca no mesmo lugar. */
  overlaps: string[];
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
  /** Horário da pessoa de hoje em diante (sem ele, vale o padrão da empresa). */
  workScheduleId: string | null;
  workScheduleName: string | null;
  /** Jornada própria antiga (de antes dos horários), enquanto ainda vale. */
  legacySchedule: WorkSchedule | null;
  /** CPF (só dígitos) que o ponto tem, vindo da ficha, para os arquivos fiscais. */
  cpf: string | null;
  /** Ficha de funcionário ligada ao usuário (de onde vêm o CPF, a admissão e o cargo). */
  employeeId: Id<"employees"> | null;
  /** Compartilha a localização em serviço (`ponto.localizacao`). */
  sharesLocation: boolean;
  /** Quando deu ciência do aviso atual de localização em serviço. */
  locationNoticeAt: number | null;
};

export type SetClocksInInput = { userId: Id<"users">; enabled: boolean };
export type SetSharesLocationInput = { userId: Id<"users">; enabled: boolean };

// ---------------------------------------------------------------------------
// Cercas das obras
// ---------------------------------------------------------------------------

/** Obras ativas e a cerca do ponto de cada uma (sem cerca: `geofence` nulo e a sugestão). */
export async function listTimeClockWorksites(ctx: QueryCtx): Promise<TimeClockWorksite[]> {
  const projects = await ctx.db.query("projects").withIndex("by_name").take(1000);
  return projects
    .filter((project) => !project.archivedAt)
    .map((project) => {
      const suggestion = suggestGeofence(project);
      const area = project.geofence ?? suggestion;
      return {
        projectId: project._id,
        name: project.name,
        address: project.address ?? null,
        status: project.status ?? null,
        geofence: project.geofence ?? null,
        suggestion,
        overlaps: area ? overlappingWorksites(area, project._id, projects) : [],
      };
    });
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

/** Usuários ativos e se cada um bate ponto pelo app, com o horário e o CPF do componente. */
export async function listTimeClockPeople(ctx: QueryCtx): Promise<ClockPerson[]> {
  const users = (
    await ctx.db
      .query("users")
      .withIndex("by_active", (q) => q.eq("isActive", true))
      .take(2000)
  ).filter((user) => !resolveRoles(user).includes("client"));
  const info = new Map(
    (
      await ctx.runQuery(components.ponto.people.clockInfo, { userIds: users.map((user) => user._id) })
    ).map((row) => [row.userId, row])
  );
  const sharing = users.filter((user) => hasPermission(user, "ponto.localizacao"));
  const noticeTimes = await listNoticeTimes(
    ctx,
    sharing.map((user) => user._id)
  );
  const employeeByUser = new Map<Id<"users">, Id<"employees">>();
  for (const employee of await ctx.db.query("employees").take(2000)) {
    if (employee.userId && !employee.archivedAt) employeeByUser.set(employee.userId, employee._id);
  }
  const people: ClockPerson[] = users.map((user) => {
    const row = info.get(user._id);
    return {
      userId: user._id,
      name: user.name,
      login: loginOf(user),
      clocksIn: hasPermission(user, "ponto.registrar"),
      workScheduleId: row?.workScheduleId ?? null,
      workScheduleName: row?.workScheduleName ?? null,
      legacySchedule: row?.legacySchedule ?? null,
      cpf: row?.cpf ?? null,
      employeeId: employeeByUser.get(user._id) ?? null,
      sharesLocation:
        hasPermission(user, "ponto.registrar") && hasPermission(user, "ponto.localizacao"),
      locationNoticeAt: noticeTimes.get(user._id) ?? null,
    };
  });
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
  if (input.enabled) {
    // O CPF do ponto vem da ficha: quem bate ponto é funcionário com CPF.
    const employee = await linkedEmployee(ctx, user._id);
    if (!employee) {
      throw ruleViolation(
        `Ligue antes ${user.name} a uma ficha de funcionário (RH → Funcionários): o CPF do ponto vem da ficha.`
      );
    }
    if (!employee.cpf) {
      throw ruleViolation(`Informe o CPF na ficha de ${employee.name} (RH → Funcionários) antes de liberar o ponto.`);
    }
    await pushEmployeeToPonto(ctx, actor, employee);
  }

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
  // O componente confere o CPF de quem passa a bater ponto (sem ele, tudo
  // volta atrás) e grava o registro "5" da ARP (inclusão ou exclusão no REP).
  await syncClockPerson(ctx, actor, user._id);
}

/**
 * Depois de uma mudança no cadastro do usuário (acessos e ajustes, ativo ou
 * não, nome, exclusão): o espelho do componente acompanha. Quem passa a bater
 * ponto precisa de CPF (a mudança inteira é desfeita sem ele) e a ARP
 * acompanha (registro "5").
 */
export async function afterClockUserChange(
  ctx: MutationCtx,
  actor: Doc<"users"> | null,
  userId: Id<"users">
): Promise<void> {
  await syncClockPerson(ctx, actor, userId);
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
