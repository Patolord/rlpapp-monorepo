import { createFileRoute } from "@tanstack/react-router";
import { getMcpEnv, mcpDelegation } from "@rlpapp/env/mcp";

import { mcpResourceUrl } from "@/lib/mcp/host";
import {
  buildProtectedResourceMetadata,
  corsHeaders,
  metadataJsonResponse,
} from "@/lib/mcp/metadata";

function handleMetadata({ request }: { request: Request }) {
  const resource = mcpResourceUrl(request);
  if ("denied" in resource) return resource.denied;
  // Sem OAuth configurado, anunciá-lo mandaria o cliente para um login que não termina.
  if (!mcpDelegation(getMcpEnv())) {
    return new Response("OAuth is not configured; connect with an agent token", { status: 404 });
  }
  return metadataJsonResponse(buildProtectedResourceMetadata(resource.url));
}

export const Route = createFileRoute(
  "/.well-known/oauth-protected-resource/mcp"
)({
  server: {
    handlers: {
      GET: handleMetadata,
      OPTIONS: async () => new Response(null, { status: 204, headers: corsHeaders }),
    },
  },
});
