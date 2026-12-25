import { z } from "zod";

const mcpEnvSchema = z.object({
  VITE_CONVEX_URL: z.url(),
  VITE_CLERK_PUBLISHABLE_KEY: z.string().min(1),
  // Token de agente (rlp_…) não precisa de nenhuma variável MCP_*. Sem estas
  // duas, os hosts são os do app e da Vercel e a URL é a do host chamado.
  MCP_RESOURCE_URL: z.url().optional(),
  MCP_ALLOWED_HOSTS: z.string().min(1).optional(),
  // Só para o OAuth do Clerk: o JWT que representa quem entrou por ele.
  MCP_JWT_ISSUER: z.url().optional(),
  MCP_JWT_PRIVATE_KEY: z.string().min(1).optional(),
  MCP_JWT_KEY_ID: z.string().min(1).default("mcp-delegation"),
  // URL *site* do deployment Convex (https://<nome>.convex.site), onde fica o
  // endpoint de verificação de tokens de agente. Derivada de VITE_CONVEX_URL
  // quando ausente.
  VITE_CONVEX_SITE_URL: z.url().optional(),
  // "1" expõe a ferramenta `call_function` (qualquer função pública por nome).
  MCP_ALLOW_RAW_CALLS: z.string().optional(),
});

export type McpEnv = z.infer<typeof mcpEnvSchema>;

function viteEnv(name: string): string | undefined {
  return (import.meta as { env?: Record<string, string | undefined> }).env?.[
    name
  ];
}

function readValue(name: string): string | undefined {
  const fromProcess =
    typeof process !== "undefined" ? process.env[name] : undefined;
  if (fromProcess && fromProcess.length > 0) return fromProcess;
  const fromVite = viteEnv(name);
  if (fromVite && fromVite.length > 0) return fromVite;
  return undefined;
}

let cached: McpEnv | undefined;

export function getMcpEnv(): McpEnv {
  if (cached) return cached;
  cached = mcpEnvSchema.parse({
    VITE_CONVEX_URL: readValue("VITE_CONVEX_URL"),
    VITE_CLERK_PUBLISHABLE_KEY: readValue("VITE_CLERK_PUBLISHABLE_KEY"),
    MCP_RESOURCE_URL: readValue("MCP_RESOURCE_URL"),
    MCP_JWT_ISSUER: readValue("MCP_JWT_ISSUER"),
    MCP_JWT_PRIVATE_KEY: readValue("MCP_JWT_PRIVATE_KEY"),
    MCP_ALLOWED_HOSTS: readValue("MCP_ALLOWED_HOSTS"),
    MCP_JWT_KEY_ID: readValue("MCP_JWT_KEY_ID"),
    VITE_CONVEX_SITE_URL: readValue("VITE_CONVEX_SITE_URL"),
    MCP_ALLOW_RAW_CALLS: readValue("MCP_ALLOW_RAW_CALLS"),
  });
  return cached;
}

export function resetMcpEnvForTests(): void {
  cached = undefined;
}

/**
 * URL do endpoint que valida tokens de agente (Convex HTTP action). O site URL
 * difere do URL do cliente só pelo TLD (`.convex.cloud` → `.convex.site`) ou,
 * no backend local, pela porta (3210 → 3211).
 */
export function deriveConvexSiteUrl(env: Pick<McpEnv, "VITE_CONVEX_URL" | "VITE_CONVEX_SITE_URL">): string {
  if (env.VITE_CONVEX_SITE_URL) return env.VITE_CONVEX_SITE_URL.replace(/\/+$/, "");
  return env.VITE_CONVEX_URL.replace(/\/+$/, "")
    .replace(".convex.cloud", ".convex.site")
    .replace(":3210", ":3211");
}

/** O OAuth do Clerk só funciona com a chave que assina o JWT de delegação. */
export function mcpDelegation(
  env: Pick<McpEnv, "MCP_JWT_ISSUER" | "MCP_JWT_PRIVATE_KEY" | "MCP_JWT_KEY_ID">
): { issuer: string; privateKeyPem: string; kid: string } | null {
  if (!env.MCP_JWT_ISSUER || !env.MCP_JWT_PRIVATE_KEY) return null;
  return {
    issuer: env.MCP_JWT_ISSUER,
    privateKeyPem: env.MCP_JWT_PRIVATE_KEY,
    kid: env.MCP_JWT_KEY_ID,
  };
}

/** Hosts em que o deployment da Vercel responde, sem o domínio próprio. */
export function vercelHosts(): string[] {
  return ["VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"]
    .map(readValue)
    .filter((host) => host !== undefined);
}

export function allowRawMcpCalls(env: Pick<McpEnv, "MCP_ALLOW_RAW_CALLS">): boolean {
  return ["1", "true", "yes"].includes((env.MCP_ALLOW_RAW_CALLS ?? "").trim().toLowerCase());
}
