import { getClerkSignUpErrorMessage } from "@rlpapp/shared/clerkErrors";
import { normalizeUsername } from "@rlpapp/shared/usernames";
import { timeClockWorkSchedule } from "@upcraft/ponto/validators";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";
import { ClerkApiError, createClerkUser, deleteClerkUser } from "./lib/clerkBackendApi";
import { ruleViolation } from "./lib/domainErrors";
import { packable, packedArg, packedOr } from "./lib/packedResult";
import {
  funcionariosLoginAction,
  funcionariosLoginMutation,
  funcionariosLoginQuery,
  funcionariosMutation,
  funcionariosQuery,
  requirePermission,
  requireUser,
} from "./lib/rbac";
import {
  assertMayCreateEmployeeLogin,
  finishEmployeeLogin,
  getEmployeeLoginView,
  linkEmployeeUser,
  listLinkableUsers,
} from "./model/hr/employeeLogin";
import {
  archiveEmployee,
  createEmployee,
  listEmployees,
  readEmployeeRow,
  restoreEmployee,
  updateEmployee,
} from "./model/hr/employees";
import { refreshClockPerson } from "./model/hr/ponto";
import { createUserWithClerkId } from "./model/identity/userAdministration";
import {
  employeeEmploymentType,
  employeePaymentMethod,
  employeeStaffGroup,
  employeeStatus,
} from "./schema/hr";

export const employeeValidator = v.object({
  _id: v.id("employees"),
  _creationTime: v.number(),
  code: v.union(v.string(), v.null()),
  name: v.string(),
  cpf: v.union(v.string(), v.null()),
  staffGroup: employeeStaffGroup,
  jobTitle: v.union(v.string(), v.null()),
  email: v.union(v.string(), v.null()),
  phone: v.union(v.string(), v.null()),
  hiredAt: v.union(v.number(), v.null()),
  notes: v.union(v.string(), v.null()),
  status: employeeStatus,
  archivedAt: v.union(v.number(), v.null()),
  paymentMethod: employeePaymentMethod,
  pixKey: v.union(v.string(), v.null()),
  baseSalaryCents: v.number(),
  receivesFoodBasket: v.boolean(),
  dailyTransitCents: v.number(),
  defaultTransportFoodDays: v.number(),
  pis: v.union(v.string(), v.null()),
  rg: v.union(v.string(), v.null()),
  ctpsNumber: v.union(v.string(), v.null()),
  ctpsSeries: v.union(v.string(), v.null()),
  ctpsState: v.union(v.string(), v.null()),
  employmentType: v.union(employeeEmploymentType, v.null()),
  userId: v.union(v.id("users"), v.null()),
  login: v.union(v.string(), v.null()),
  createdAt: v.number(),
  updatedAt: v.union(v.number(), v.null()),
});

export const list = funcionariosQuery({
  args: {
    search: v.optional(v.string()),
    includeArchived: v.optional(v.boolean()),
    status: v.optional(employeeStatus),
    staffGroup: v.optional(employeeStaffGroup),
    ...packedArg,
  },
  returns: packable(v.array(employeeValidator)),
  handler: async (ctx, { packed, ...args }) => {
    return packedOr(packed, await listEmployees(ctx, args));
  },
});

export const get = funcionariosQuery({
  args: { employeeId: v.id("employees") },
  returns: v.union(employeeValidator, v.null()),
  handler: async (ctx, args) => {
    const employee = await ctx.db.get("employees", args.employeeId);
    return employee ? await readEmployeeRow(ctx, employee) : null;
  },
});

export const create = funcionariosMutation({
  args: {
    code: v.optional(v.string()),
    name: v.string(),
    cpf: v.optional(v.string()),
    // Padrão: obra. Define os padrões de cesta, passagem e dias quando omitidos.
    staffGroup: v.optional(employeeStaffGroup),
    jobTitle: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    hiredAt: v.optional(v.number()),
    notes: v.optional(v.string()),
    status: v.optional(employeeStatus),
    paymentMethod: v.optional(employeePaymentMethod),
    pixKey: v.optional(v.string()),
    baseSalaryCents: v.optional(v.number()),
    receivesFoodBasket: v.optional(v.boolean()),
    dailyTransitCents: v.optional(v.number()),
    defaultTransportFoodDays: v.optional(v.number()),
    pis: v.optional(v.string()),
    rg: v.optional(v.string()),
    ctpsNumber: v.optional(v.string()),
    ctpsSeries: v.optional(v.string()),
    ctpsState: v.optional(v.string()),
    employmentType: v.optional(employeeEmploymentType),
  },
  returns: v.id("employees"),
  handler: async (ctx, args) => {
    return await createEmployee(ctx, ctx.user, args);
  },
});

export const update = funcionariosMutation({
  args: {
    employeeId: v.id("employees"),
    code: v.optional(v.union(v.string(), v.null())),
    name: v.optional(v.string()),
    cpf: v.optional(v.union(v.string(), v.null())),
    staffGroup: v.optional(employeeStaffGroup),
    jobTitle: v.optional(v.union(v.string(), v.null())),
    email: v.optional(v.union(v.string(), v.null())),
    phone: v.optional(v.union(v.string(), v.null())),
    hiredAt: v.optional(v.union(v.number(), v.null())),
    notes: v.optional(v.union(v.string(), v.null())),
    status: v.optional(employeeStatus),
    paymentMethod: v.optional(employeePaymentMethod),
    pixKey: v.optional(v.union(v.string(), v.null())),
    baseSalaryCents: v.optional(v.number()),
    receivesFoodBasket: v.optional(v.boolean()),
    dailyTransitCents: v.optional(v.number()),
    defaultTransportFoodDays: v.optional(v.number()),
    pis: v.optional(v.union(v.string(), v.null())),
    rg: v.optional(v.union(v.string(), v.null())),
    ctpsNumber: v.optional(v.union(v.string(), v.null())),
    ctpsSeries: v.optional(v.union(v.string(), v.null())),
    ctpsState: v.optional(v.union(v.string(), v.null())),
    employmentType: v.optional(v.union(employeeEmploymentType, v.null())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await updateEmployee(ctx, ctx.user, args);
    return null;
  },
});

export const archive = funcionariosMutation({
  args: { employeeId: v.id("employees") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await archiveEmployee(ctx, ctx.user, args.employeeId);
    return null;
  },
});

export const restore = funcionariosMutation({
  args: { employeeId: v.id("employees") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await restoreEmployee(ctx, ctx.user, args.employeeId);
    return null;
  },
});

// ---------------------------------------------------------------------------
// Login do funcionário
// ---------------------------------------------------------------------------

/** O login da ficha, se bate ponto, o horário e o CPF que o ponto tem. */
export const loginInfo = funcionariosQuery({
  args: { employeeId: v.id("employees") },
  returns: v.union(
    v.object({
      user: v.union(
        v.object({
          _id: v.id("users"),
          name: v.string(),
          login: v.union(v.string(), v.null()),
          isActive: v.boolean(),
          clocksIn: v.boolean(),
        }),
        v.null()
      ),
      workScheduleId: v.union(v.string(), v.null()),
      workScheduleName: v.union(v.string(), v.null()),
      legacySchedule: v.union(timeClockWorkSchedule, v.null()),
      pontoCpf: v.union(v.string(), v.null()),
    }),
    v.null()
  ),
  handler: async (ctx, args) => await getEmployeeLoginView(ctx, args.employeeId),
});

/** Usuários que podem ser ligados à ficha (os de nome igual primeiro). */
export const linkableUsers = funcionariosLoginQuery({
  args: { employeeId: v.id("employees") },
  returns: v.array(
    v.object({
      _id: v.id("users"),
      name: v.string(),
      login: v.union(v.string(), v.null()),
      suggested: v.boolean(),
    })
  ),
  handler: async (ctx, args) => await listLinkableUsers(ctx, args.employeeId),
});

/** Liga a ficha a um usuário que já existe (ou desliga, com `userId: null`). */
export const linkUser = funcionariosLoginMutation({
  args: { employeeId: v.id("employees"), userId: v.union(v.id("users"), v.null()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    await linkEmployeeUser(ctx, ctx.user, args);
    return null;
  },
});

/**
 * Cria o login do funcionário: conta no Clerk só com usuário e senha (sem
 * e-mail), usuário sem acessos ligado à ficha e, com `clocksIn`, o ponto
 * liberado (precisa do CPF na ficha). Se a gravação falhar, a conta do Clerk
 * é apagada.
 */
export const createLogin = funcionariosLoginAction({
  args: {
    employeeId: v.id("employees"),
    username: v.string(),
    password: v.string(),
    clocksIn: v.boolean(),
  },
  returns: v.id("users"),
  handler: async (ctx, args): Promise<Id<"users">> => {
    const username = normalizeUsername(args.username);
    if (!username) throw ruleViolation("Informe o login");
    const { name } = await ctx.runQuery(internal.employees.prepareLogin, {
      employeeId: args.employeeId,
      clocksIn: args.clocksIn,
    });
    const parts = name.trim().split(/\s+/);
    let clerkId: string;
    try {
      clerkId = await createClerkUser({
        username,
        password: args.password,
        firstName: parts[0] ?? name,
        lastName: parts.length > 1 ? parts.slice(1).join(" ") : (parts[0] ?? name),
      });
    } catch (error) {
      if (error instanceof ClerkApiError) {
        throw ruleViolation(
          getClerkSignUpErrorMessage({ errors: [{ code: error.code, message: error.message }] })
        );
      }
      throw error;
    }
    try {
      return await ctx.runMutation(internal.employees.finishLogin, {
        employeeId: args.employeeId,
        clerkId,
        username,
        clocksIn: args.clocksIn,
      });
    } catch (error) {
      await deleteClerkUser(clerkId).catch((cleanup: unknown) =>
        console.error("createLogin: conta do Clerk não apagada", clerkId, cleanup)
      );
      throw error;
    }
  },
});

export const prepareLogin = internalQuery({
  args: { employeeId: v.id("employees"), clocksIn: v.boolean() },
  returns: v.object({ name: v.string() }),
  handler: async (ctx, args) => {
    const { name } = await assertMayCreateEmployeeLogin(ctx, args);
    return { name };
  },
});

export const finishLogin = internalMutation({
  args: {
    employeeId: v.id("employees"),
    clerkId: v.string(),
    username: v.string(),
    clocksIn: v.boolean(),
  },
  returns: v.id("users"),
  handler: async (ctx, args) => {
    const actor = await requireUser(ctx);
    requirePermission(actor, "rh.funcionarios.login");
    const { name, phone } = await assertMayCreateEmployeeLogin(ctx, args);
    const userId = await createUserWithClerkId(ctx, {
      clerkId: args.clerkId,
      name,
      username: args.username,
      roles: [],
      phone,
    });
    await refreshClockPerson(ctx, actor, userId);
    await finishEmployeeLogin(ctx, actor, { ...args, userId });
    return userId;
  },
});
