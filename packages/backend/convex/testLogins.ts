import type { Role } from "@rlpapp/shared/auth/permissions";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import {
  isClerkDevelopmentInstance,
  upsertClerkUserByUsername,
} from "./lib/clerkBackendApi";
import { ruleViolation } from "./lib/domainErrors";
import { refreshClockPerson } from "./model/hr/ponto";
import { testLogins, upsertTestLogin } from "./model/identity/testLogins";
import { accessRoles } from "./schema/identity";

// Logins de teste (um por acesso) para staging, dev e previews. Rodado à mão
// ou pelo seed de staging (scripts/staging-seed.mjs):
//   npx convex run --deployment staging testLogins:seed '{"password":"…"}'
// Funções internas: não entram no catálogo do MCP nem na API.

const MIN_PASSWORD_LENGTH = 12;

/**
 * Este deployment aceita logins de teste? Só quando está ligado à instância de
 * desenvolvimento do Clerk, o que nunca é o caso de produção. O seed de
 * staging pergunta isto antes de substituir os dados do destino.
 */
export const enabled = internalQuery({
  args: {},
  returns: v.boolean(),
  handler: async () => {
    return isClerkDevelopmentInstance();
  },
});

/**
 * Cria (ou regrava) no Clerk e no cadastro um login de teste por acesso, todos
 * com a senha informada. Recusa em produção: só roda com a chave de uma
 * instância de desenvolvimento do Clerk.
 */
export const seed = internalAction({
  args: { password: v.string() },
  returns: v.array(
    v.object({
      username: v.string(),
      name: v.string(),
      roles: v.array(accessRoles),
      created: v.boolean(),
    })
  ),
  handler: async (ctx, args) => {
    if (!isClerkDevelopmentInstance()) {
      throw ruleViolation(
        "Logins de teste só existem em deployments ligados à instância de desenvolvimento do Clerk (CLERK_SECRET_KEY sk_test_…)"
      );
    }
    if (args.password.length < MIN_PASSWORD_LENGTH) {
      throw ruleViolation(
        `A senha dos logins de teste precisa de pelo menos ${MIN_PASSWORD_LENGTH} caracteres`
      );
    }

    const result: Array<{
      username: string;
      name: string;
      roles: Role[];
      created: boolean;
    }> = [];
    for (const login of testLogins()) {
      const { clerkId, created } = await upsertClerkUserByUsername({
        username: login.username,
        password: args.password,
        firstName: login.firstName,
        lastName: login.lastName,
      });
      await ctx.runMutation(internal.testLogins.upsert, {
        clerkId,
        username: login.username,
        name: login.name,
        roles: login.roles,
      });
      result.push({
        username: login.username,
        name: login.name,
        roles: login.roles,
        created,
      });
    }
    return result;
  },
});

export const upsert = internalMutation({
  args: {
    clerkId: v.string(),
    username: v.string(),
    name: v.string(),
    roles: v.array(accessRoles),
  },
  returns: v.id("users"),
  handler: async (ctx, args) => {
    const id = await upsertTestLogin(ctx, args);
    await refreshClockPerson(ctx, null, id);
    return id;
  },
});
