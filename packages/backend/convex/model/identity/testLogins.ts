import { ROLES, ROLE_LABELS, type Role } from "@rlpapp/shared/auth/permissions";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { accessFields } from "./users";

/**
 * Logins de teste: uma conta por acesso, para os deployments que não são
 * produção (staging, dev, preview). Quem testa entra como "Compras" ou
 * "Técnico de campo" sem depender da conta de uma pessoa.
 */

/** Todo login de teste começa assim; nenhuma conta de pessoa usa o prefixo. */
export const TEST_LOGIN_PREFIX = "teste_";

// O login diz o perfil em português. Um acesso novo em ROLES não compila sem
// entrar aqui, então todo acesso ganha o seu login de teste.
const USERNAME_SUFFIX: Record<Role, string> = {
  director: "diretoria",
  admin: "admin",
  engenheiro: "engenheiro",
  engenharia: "engenharia",
  compras: "compras",
  estoque: "estoque",
  rh: "rh",
  takeoff: "takeoff",
  qr_operator: "tecnico",
  client: "cliente",
};

export type TestLogin = {
  username: string;
  firstName: string;
  lastName: string;
  /** Nome completo, como aparece no app. */
  name: string;
  roles: Role[];
};

/** Um login por acesso, na ordem de ROLES. */
export function testLogins(): TestLogin[] {
  return ROLES.map((role) => {
    const firstName = "Teste";
    const lastName = ROLE_LABELS[role];
    return {
      username: `${TEST_LOGIN_PREFIX}${USERNAME_SUFFIX[role]}`,
      firstName,
      lastName,
      name: `${firstName} ${lastName}`,
      roles: [role],
    };
  });
}

export type UpsertTestLoginInput = {
  clerkId: string;
  username: string;
  name: string;
  roles: readonly string[];
};

/**
 * Cadastro do login de teste, pela conta do Clerk. Rodar de novo devolve o
 * nome e os acessos ao padrão e reativa o cadastro: o login de teste é um
 * ponto de partida conhecido, mesmo depois de alguém mexer nele.
 */
export async function upsertTestLogin(
  ctx: MutationCtx,
  input: UpsertTestLoginInput
): Promise<Id<"users">> {
  const fields = {
    name: input.name,
    username: input.username,
    ...accessFields(input.roles),
    permissionGrants: undefined,
    permissionDenials: undefined,
    whatsappInboxId: undefined,
    whatsappPrivateInboxId: undefined,
    isActive: true,
  };
  const existing = await ctx.db
    .query("users")
    .withIndex("by_clerkId", (q) => q.eq("clerkId", input.clerkId))
    .first();
  if (existing) {
    await ctx.db.patch("users", existing._id, fields);
    return existing._id;
  }
  return await ctx.db.insert("users", {
    ...fields,
    clerkId: input.clerkId,
    createdAt: Date.now(),
  });
}
