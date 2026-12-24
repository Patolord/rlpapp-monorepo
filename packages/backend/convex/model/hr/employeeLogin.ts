/**
 * Login do funcionário (RH → Funcionários). Todo funcionário ativo deve ter um
 * login (`employees.userId`); um usuário pode existir sem ficha (sócio
 * externo, consultor). O login nasce pela ficha só com usuário e senha, sem
 * e-mail e sem acessos, e com o ponto quando liberado; ou a ficha é ligada a um
 * usuário que já existe. O CPF, a admissão e o cargo vão da ficha para o ponto
 * (`employeePonto.ts`).
 */

import { resolveRoles } from "@rlpapp/shared/auth/permissions";
import type { WorkSchedule } from "@upcraft/ponto/pontoDay";
import { components } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { alreadyExists, notFound, ruleViolation } from "../../lib/domainErrors";
import { hasPermission } from "../../lib/rbac";
import { normalizeText } from "../kernel/text";
import { clearPontoPersonData, linkedEmployee, pushEmployeeToPonto } from "./employeePonto";
import { loginOf } from "./ponto";
import { setUserClocksIn } from "./timeClockSettings";
import { employeeRecords } from "./employeeRecord";

export type EmployeeLoginView = {
  user: {
    _id: Id<"users">;
    name: string;
    login: string | null;
    isActive: boolean;
    clocksIn: boolean;
  } | null;
  /** Horário do ponto da pessoa de hoje em diante (sem ele, vale o padrão da empresa). */
  workScheduleId: string | null;
  workScheduleName: string | null;
  /** Jornada própria antiga (de antes dos horários), enquanto ainda vale. */
  legacySchedule: WorkSchedule | null;
  /** CPF que o ponto tem hoje (deve ser o da ficha). */
  pontoCpf: string | null;
};

export type LinkableUser = {
  _id: Id<"users">;
  name: string;
  login: string | null;
  /** O nome bate com o da ficha: sugerido para o vínculo. */
  suggested: boolean;
};

const MAX_USERS = 2000;

async function activeEmployee(ctx: QueryCtx | MutationCtx, employeeId: Id<"employees">) {
  const employee = await ctx.db.get("employees", employeeId);
  if (!employee) throw notFound("Funcionário não encontrado");
  if (employee.archivedAt) throw ruleViolation("Funcionário arquivado — restaure antes de mexer no login");
  return employee;
}

/** O login da ficha, se bate ponto e com qual horário. */
export async function getEmployeeLoginView(
  ctx: QueryCtx,
  employeeId: Id<"employees">
): Promise<EmployeeLoginView | null> {
  const employee = await ctx.db.get("employees", employeeId);
  if (!employee) return null;
  const user = employee.userId ? await ctx.db.get("users", employee.userId) : null;
  if (!user) {
    return { user: null, workScheduleId: null, workScheduleName: null, legacySchedule: null, pontoCpf: null };
  }
  const [info] = await ctx.runQuery(components.ponto.people.clockInfo, { userIds: [user._id] });
  return {
    user: {
      _id: user._id,
      name: user.name,
      login: loginOf(user),
      isActive: user.isActive,
      clocksIn: hasPermission(user, "ponto.registrar"),
    },
    workScheduleId: info?.workScheduleId ?? null,
    workScheduleName: info?.workScheduleName ?? null,
    legacySchedule: info?.legacySchedule ?? null,
    pontoCpf: info?.cpf ?? null,
  };
}

/**
 * Usuários ativos que podem ser ligados à ficha: sem outra ficha não arquivada
 * e que não são clientes. Os de nome igual ao da ficha vêm primeiro.
 */
export async function listLinkableUsers(
  ctx: QueryCtx,
  employeeId: Id<"employees">
): Promise<LinkableUser[]> {
  const employee = await ctx.db.get("employees", employeeId);
  if (!employee) return [];
  const linked = new Set<Id<"users">>();
  for (const row of await ctx.db.query("employees").take(MAX_USERS)) {
    if (row.userId && !row.archivedAt && row._id !== employeeId) linked.add(row.userId);
  }
  const users = await ctx.db
    .query("users")
    .withIndex("by_active", (q) => q.eq("isActive", true))
    .take(MAX_USERS);
  const result = users
    .filter((user) => !linked.has(user._id) && !resolveRoles(user).includes("client"))
    .map((user) => ({
      _id: user._id,
      name: user.name,
      login: loginOf(user),
      suggested: sameName(user.name, employee.nameNormalized),
    }));
  return result.sort(
    (a, b) => Number(b.suggested) - Number(a.suggested) || a.name.localeCompare(b.name, "pt-BR")
  );
}

/** Mesmo nome, ou o nome do usuário é o começo do da ficha ("Wellington" de "Wellington Bispo"). */
function sameName(userName: string, employeeNameNormalized: string): boolean {
  const name = normalizeText(userName);
  if (!name) return false;
  return name === employeeNameNormalized || employeeNameNormalized.startsWith(`${name} `);
}

/**
 * Liga a ficha a um usuário (ou desliga, com `userId: null`). O CPF, a admissão
 * e o cargo da ficha vão para o ponto do usuário; o usuário anterior fica sem
 * eles. Quem bate ponto não perde a ficha: retire antes a marcação de ponto.
 */
export async function linkEmployeeUser(
  ctx: MutationCtx,
  actor: Doc<"users">,
  input: { employeeId: Id<"employees">; userId: Id<"users"> | null }
): Promise<void> {
  const employee = await activeEmployee(ctx, input.employeeId);
  const previousId = employee.userId ?? null;
  if (previousId === input.userId) return;

  let user: Doc<"users"> | null = null;
  if (input.userId) {
    user = await ctx.db.get("users", input.userId);
    if (!user) throw notFound("Usuário não encontrado");
    if (!user.isActive) throw ruleViolation("Usuário inativo");
    if (resolveRoles(user).includes("client")) {
      throw ruleViolation("Usuário de cliente não pode ser ligado a um funcionário");
    }
    const other = await linkedEmployee(ctx, user._id);
    if (other && other._id !== employee._id) {
      throw alreadyExists(`${user.name} já está ligado à ficha de ${other.name}`);
    }
  }
  const previous = previousId ? await ctx.db.get("users", previousId) : null;
  if (previous && hasPermission(previous, "ponto.registrar")) {
    throw ruleViolation(
      `${previous.name} bate ponto e o CPF do ponto vem desta ficha. Retire antes a marcação de ponto (Ponto → Configurações).`
    );
  }

  await employeeRecords.patch(ctx, employee, {
    userId: input.userId ?? undefined,
    updatedAt: Date.now(),
    updatedByUserId: actor._id,
  });
  await logAudit(ctx, actor, {
    action: "update",
    tableName: "employees",
    recordId: employee._id,
    entityLabel: employee.name,
    details: user ? `Login ligado: ${user.name}` : "Login desligado da ficha",
    snapshotBefore: { userId: previousId ?? undefined },
    snapshotAfter: { userId: input.userId ?? undefined },
  });
  if (previous) await clearPontoPersonData(ctx, actor, previous._id);
  const updated = await ctx.db.get("employees", employee._id);
  if (updated) await pushEmployeeToPonto(ctx, actor, updated);
}

/**
 * Confere se a ficha pode ganhar um login: antes de criar a conta no Clerk
 * (assim uma recusa não deixa conta solta) e de novo ao gravar o usuário.
 * Devolve o nome e o telefone da ficha, que o usuário novo recebe.
 */
export async function assertMayCreateEmployeeLogin(
  ctx: QueryCtx | MutationCtx,
  input: { employeeId: Id<"employees">; clocksIn: boolean }
): Promise<{ name: string; phone: string | undefined }> {
  const employee = await activeEmployee(ctx, input.employeeId);
  if (employee.userId && (await ctx.db.get("users", employee.userId))) {
    throw alreadyExists(`${employee.name} já tem login`);
  }
  if (input.clocksIn && !employee.cpf) {
    throw ruleViolation(`Informe o CPF na ficha de ${employee.name} antes de liberar o ponto`);
  }
  return { name: employee.name, phone: employee.phone };
}

/**
 * Depois de gravado o usuário da conta recém-criada no Clerk (sem acessos):
 * liga à ficha, leva os dados da ficha ao ponto e, se pedido, libera a
 * marcação de ponto.
 */
export async function finishEmployeeLogin(
  ctx: MutationCtx,
  actor: Doc<"users">,
  input: { employeeId: Id<"employees">; userId: Id<"users">; username: string; clocksIn: boolean }
): Promise<void> {
  const employee = await activeEmployee(ctx, input.employeeId);
  await logAudit(ctx, actor, {
    action: "create",
    tableName: "users",
    recordId: input.userId,
    entityLabel: employee.name,
    details: `Login criado pela ficha do funcionário (${input.username})`,
    snapshotAfter: { username: input.username, roles: [] },
  });
  await linkEmployeeUser(ctx, actor, { employeeId: employee._id, userId: input.userId });
  if (input.clocksIn) await setUserClocksIn(ctx, actor, { userId: input.userId, enabled: true });
}
