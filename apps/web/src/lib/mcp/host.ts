import { getMcpEnv, vercelHosts } from "@rlpapp/env/mcp";

/** Domínios do app; `MCP_ALLOWED_HOSTS` troca esta lista. */
const DEFAULT_HOSTS = ["app.rlpeng.com.br", "staging.rlpeng.com.br", "localhost:3001"];

export function parseAllowedHosts(value: string): string[] {
  return value
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter((host) => host.length > 0);
}

export function isAllowedHost(
  hostHeader: string | null,
  allowedHosts: string[]
): boolean {
  if (!hostHeader) return false;
  if (hostHeader.includes(",")) return false;
  const host = hostHeader.trim().toLowerCase();
  if (!host) return false;
  return allowedHosts.includes(host);
}

/**
 * URL do `/mcp` no host chamado, ou a resposta de recusa quando o host não é
 * do app. O host só entra na URL depois de conferido.
 */
export function mcpResourceUrl(request: Request): { url: string } | { denied: Response } {
  let env: ReturnType<typeof getMcpEnv>;
  try {
    env = getMcpEnv();
  } catch {
    return { denied: new Response("MCP is not configured", { status: 503 }) };
  }
  const allowed = env.MCP_ALLOWED_HOSTS
    ? parseAllowedHosts(env.MCP_ALLOWED_HOSTS)
    : [...DEFAULT_HOSTS, ...vercelHosts()];
  const host = request.headers.get("host")?.trim().toLowerCase();
  if (!host || !isAllowedHost(host, allowed)) {
    return { denied: new Response("Forbidden", { status: 403 }) };
  }
  const protocol = host.startsWith("localhost") ? "http" : "https";
  return { url: env.MCP_RESOURCE_URL ?? `${protocol}://${host}/mcp` };
}
