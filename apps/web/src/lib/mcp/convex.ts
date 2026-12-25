import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { getMcpEnv, mcpDelegation } from "@rlpapp/env/mcp";

import { api } from "@rlpapp/backend/convex/_generated/api";

import type { EngineeringAdapter } from "./adapter";
import type { McpPrincipal } from "./auth";
import { signDelegationJwt } from "./delegation";

/**
 * Cliente Convex autenticado como o principal da conexão. Com token de agente,
 * usa o JWT que o próprio Convex devolveu ao verificá-lo; com OAuth, assina um
 * JWT de delegação RS256 curto (`sub` = Clerk user id).
 */
async function convexJwt(principal: McpPrincipal): Promise<string> {
  if (principal.convexToken) return principal.convexToken;
  const delegation = mcpDelegation(getMcpEnv());
  if (!delegation) {
    throw new Error("Set API_JWT_PRIVATE_KEY on Convex, or MCP_JWT_* for OAuth");
  }
  return await signDelegationJwt(principal.userId, {
    ...delegation,
    claims: principal.agentToken
      ? {
          agent_token: {
            id: principal.agentToken.id,
            permission: principal.agentToken.permission,
          },
        }
      : undefined,
  });
}

export async function createDelegatedConvexClient(
  principal: McpPrincipal
): Promise<ConvexHttpClient> {
  const client = new ConvexHttpClient(getMcpEnv().VITE_CONVEX_URL);
  client.setAuth(await convexJwt(principal));
  return client;
}

export async function createConvexEngineeringAdapter(
  principal: McpPrincipal
): Promise<EngineeringAdapter> {
  const client = await createDelegatedConvexClient(principal);

  return {
    listProjects: (args) => client.query(api.projects.list, args),
    resolveProject: (args) => client.query(api.projects.resolve, args),
    getProjectOverview: (args) => client.query(api.projects.getOverview, args),
    getProjectHierarchy: (args) =>
      client.query(api.projects.getHierarchy, args),
    getEquipment: (args) => client.query(api.equipment.getForEngineering, args),
    getProjectReport: (args) => client.query(api.reports.getProjectReport, args),
  };
}

export type FunctionKind = "query" | "mutation" | "action";

/**
 * Chamada genérica por caminho (`modulo:funcao`), usada pelas ferramentas
 * derivadas do catálogo. Os argumentos já foram validados pelo schema zod
 * gerado a partir do validador da própria função.
 */
export type ConvexCaller = {
  call: (
    kind: FunctionKind,
    path: string,
    args: Record<string, unknown>
  ) => Promise<unknown>;
};

export type ConvexCallerFactory = (
  principal: McpPrincipal
) => ConvexCaller | Promise<ConvexCaller>;

export async function createConvexCaller(
  principal: McpPrincipal
): Promise<ConvexCaller> {
  const client = await createDelegatedConvexClient(principal);
  return {
    call: async (kind, path, args) => {
      switch (kind) {
        case "query":
          return await client.query(makeFunctionReference<"query">(path), args);
        case "mutation":
          return await client.mutation(
            makeFunctionReference<"mutation">(path),
            args
          );
        case "action":
          return await client.action(makeFunctionReference<"action">(path), args);
      }
    },
  };
}
