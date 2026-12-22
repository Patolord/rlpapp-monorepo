import pontoTest, { runInPonto } from "@upcraft/ponto/test";
import { clockPersonOf } from "../convex/model/hr/ponto";
import { convexTest } from "convex-test";
import { rolesFromLegacy } from "@rlpapp/shared/auth/permissions";
import { api } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

export const modules = import.meta.glob([
  "../convex/**/*.ts",
  "../convex/**/*.js",
  "!../convex/**/*.d.ts",
]);

/** Roda um handler dentro do componente do ponto (as tabelas do REP-P moram lá). */
export { runInPonto };

export function setup() {
  const t = convexTest(schema, modules);
  // O ponto (REP-P) é o componente @upcraft/ponto (convex.config.ts).
  pontoTest.register(t);
  return t;
}

type TestConvex = ReturnType<typeof setup>;

/** Insere um usuário e retorna o cliente autenticado como ele. */
export async function withUser(
  t: TestConvex,
  overrides: Partial<Doc<"users">> & { clerkId: string }
) {
  const user = await t.run(async (ctx) => {
    // Fixtures informam `roles`, ou role + department (atalho legado, traduzido
    // na hora; o documento gravado só tem `roles`).
    const id = await ctx.db.insert("users", {
      name: overrides.name ?? "Usuário Teste",
      email: overrides.email,
      clerkId: overrides.clerkId,
      roles:
        overrides.roles ??
        rolesFromLegacy(overrides.role ?? "operator", overrides.department),
      permissionGrants: overrides.permissionGrants,
      permissionDenials: overrides.permissionDenials,
      whatsappInboxId: overrides.whatsappInboxId,
      isActive: overrides.isActive ?? true,
      createdAt: Date.now(),
    });
    return (await ctx.db.get("users", id))!;
  });
  await mirrorClockPerson(t, user);
  return t.withIdentity({ subject: overrides.clerkId });
}

/**
 * O espelho da pessoa no componente do ponto, como o app mantém a cada
 * mudança no cadastro (`people.sync`), mas direto na tabela: sem a ARP nem a
 * exigência de CPF, como o usuário inserido direto no banco.
 */
export async function mirrorClockPerson(t: TestConvex, user: Doc<"users">) {
  const person = clockPersonOf(user);
  await runInPonto(t, async (ctx) => {
    const existing = await ctx.db
      .query("clockPeople")
      .withIndex("by_user", (q) => q.eq("userId", person.userId))
      .unique();
    const fields = { ...person, login: person.login ?? undefined, updatedAt: Date.now() };
    if (existing) await ctx.db.replace("clockPeople", existing._id, fields);
    else await ctx.db.insert("clockPeople", fields);
  });
}


type Tester = ReturnType<TestConvex["withIdentity"]>;

/**
 * O CPF do ponto de um usuário, como o RH informa: na ficha de funcionário
 * ligada a ele (criada e ligada aqui se ainda não existir). `null` tira o CPF
 * da ficha. `hr` precisa de `rh.funcionarios.login`.
 */
export async function setPontoCpf(
  t: TestConvex,
  hr: Tester,
  userId: Id<"users"> | string,
  cpf: string | null
) {
  const id = userId as Id<"users">;
  const found = await t.run(async (ctx) => {
    const user = await ctx.db.get("users", id);
    const rows = await ctx.db
      .query("employees")
      .withIndex("by_user", (q) => q.eq("userId", id))
      .collect();
    return { name: user?.name ?? "Funcionário", employee: rows.find((row) => !row.archivedAt) ?? null };
  });
  if (found.employee) {
    await hr.mutation(api.employees.update, { employeeId: found.employee._id, cpf });
    return found.employee._id;
  }
  const employeeId = await hr.mutation(api.employees.create, {
    name: found.name,
    cpf: cpf ?? undefined,
  });
  await hr.mutation(api.employees.linkUser, { employeeId, userId: id });
  return employeeId;
}
