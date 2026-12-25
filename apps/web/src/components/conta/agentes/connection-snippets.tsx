import { env } from "@rlpapp/env/web";
import { useEffect, useState } from "react";

import { CodeBlock } from "@/components/conta/agentes/code-block";
import { Button } from "@/components/ui/button";
import { TOOL_AREA_LABELS, TOOL_AREA_NAMES, type ToolArea } from "@/lib/mcp/areas";

/** URL do servidor MCP deste app (mesma origem da página). */
export function useMcpUrl(): string {
  const [origin, setOrigin] = useState("https://<app>");
  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);
  return `${origin}/mcp`;
}

/**
 * Base da API HTTP para agentes (`/api/v1`), servida pelo próprio deployment
 * Convex no domínio *site* (`.convex.cloud` → `.convex.site`; no backend
 * local, porta 3210 → 3211).
 */
export function apiBaseUrl(): string {
  return `${env.VITE_CONVEX_URL.replace(/\/+$/, "")
    .replace(".convex.cloud", ".convex.site")
    .replace(":3210", ":3211")}/api/v1`;
}

const CLIENTS = {
  grok: "Grok (API)",
  "grok-bot": "Grok Bot",
  "claude-code": "Claude Code",
  cursor: "Cursor / Claude Desktop",
  curl: "curl (MCP)",
  http: "API HTTP (curl)",
} as const;
type ClientId = keyof typeof CLIENTS;

export function ConnectionSnippets({
  mcpUrl: baseUrl,
  token,
}: {
  mcpUrl: string;
  token: string;
}) {
  const [client, setClient] = useState<ClientId>("grok");
  const [areas, setAreas] = useState<readonly ToolArea[]>([]);
  const apiUrl = apiBaseUrl();
  // Na ordem da lista, para a mesma escolha dar sempre a mesma URL.
  const chosen = TOOL_AREA_NAMES.filter((area) => areas.includes(area));
  const mcpUrl = chosen.length > 0 ? `${baseUrl}?areas=${chosen.join(",")}` : baseUrl;
  const toggle = (area: ToolArea) =>
    setAreas(areas.includes(area) ? areas.filter((one) => one !== area) : [...areas, area]);
  const snippets = {
    http: `# Quem sou eu / o que posso chamar
curl ${apiUrl}/me -H "Authorization: Bearer ${token}"
curl "${apiUrl}/functions?search=supplier" -H "Authorization: Bearer ${token}"

# Consultar e gravar (path = "modulo:funcao")
curl ${apiUrl}/query -H "Authorization: Bearer ${token}" \\
  -H "Content-Type: application/json" \\
  -d '{"path":"suppliers:list","args":{}}'
curl ${apiUrl}/mutation -H "Authorization: Bearer ${token}" \\
  -H "Content-Type: application/json" \\
  -d '{"path":"customers:create","args":{"name":"Cliente"}}'`,
    grok: `curl https://api.grok.com/v1/responses \\
  -H "Authorization: Bearer $XAI_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(
    {
      model: "grok-4.7",
      input: "Quais ordens de compra esperam autorização?",
      tools: [
        { type: "mcp", server_label: "rlp", server_url: mcpUrl, authorization: token },
      ],
    },
    null,
    2
  )}'`,
    "grok-bot": `Adicione um servidor MCP personalizado:
nome: rlp
URL: ${mcpUrl}
cabeçalho: Authorization
valor: Bearer ${token}`,
    "claude-code": `claude mcp add --transport http rlp "${mcpUrl}" \\
  --header "Authorization: Bearer ${token}"`,
    cursor: JSON.stringify(
      {
        mcpServers: {
          rlp: { url: mcpUrl, headers: { Authorization: `Bearer ${token}` } },
        },
      },
      null,
      2
    ),
    curl: `curl "${mcpUrl}" \\
  -H "Authorization: Bearer ${token}" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
  } satisfies Record<ClientId, string>;
  return (
    <div className="space-y-3">
      {client !== "http" && (
        <fieldset className="space-y-1.5">
          <legend className="text-xs text-muted-foreground">
            O que o agente vai usar. Sem escolher, ele carrega todas as
            ferramentas, o que custa mais por conversa.
          </legend>
          <div className="flex flex-wrap gap-1">
            {TOOL_AREA_NAMES.map((area) => (
              <Button
                key={area}
                type="button"
                size="xs"
                variant={areas.includes(area) ? "default" : "outline"}
                aria-pressed={areas.includes(area)}
                onClick={() => toggle(area)}
              >
                {TOOL_AREA_LABELS[area]}
              </Button>
            ))}
          </div>
        </fieldset>
      )}
      <div className="flex flex-wrap gap-1">
        {(Object.keys(CLIENTS) as ClientId[]).map((value) => (
          <Button
            key={value}
            type="button"
            size="xs"
            variant={client === value ? "default" : "outline"}
            onClick={() => setClient(value)}
          >
            {CLIENTS[value]}
          </Button>
        ))}
      </div>
      {client === "grok-bot" && (
        <p className="text-xs text-muted-foreground">
          O Grok Bot recebe o token na própria conversa, e quem abrir a conversa
          consegue ver o token. Use um token só para ele e revogue se compartilhar
          a conversa.
        </p>
      )}
      <CodeBlock code={snippets[client]} label="Configuração" />
    </div>
  );
}
