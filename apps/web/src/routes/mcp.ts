import { createFileRoute } from "@tanstack/react-router";

import { mcpResourceUrl } from "@/lib/mcp/host";
import { createAuthenticatedMcpHandler } from "@/lib/mcp/server";

// Autentica token de agente (rlp_…) ou OAuth do Clerk e monta, por
// requisição, as ferramentas que o usuário autenticado pode usar.
async function handleMcp({ request }: { request: Request }): Promise<Response> {
  const resource = mcpResourceUrl(request);
  if ("denied" in resource) return resource.denied;
  return await createAuthenticatedMcpHandler({ resourceUrl: resource.url })(request);
}

export const Route = createFileRoute("/mcp")({
  server: {
    handlers: {
      GET: handleMcp,
      POST: handleMcp,
      DELETE: handleMcp,
      OPTIONS: async () =>
        new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
            "Access-Control-Allow-Headers":
              "Authorization, Content-Type, MCP-Protocol-Version, Mcp-Session-Id",
          },
        }),
    },
  },
});
