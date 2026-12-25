import { ConvexError } from "convex/values";
import { env } from "../../_generated/server";

export const DEFAULT_CHATWOOT_BASE_URL = "https://chatwoot.upcraftcrew.com";
export const DEFAULT_CHATWOOT_ACCOUNT_ID = "4";

type ChatwootErrorCode =
  | "CHATWOOT_NOT_CONFIGURED"
  | "CHATWOOT_SEND_DISABLED"
  | "CHATWOOT_NOT_FOUND"
  | "CHATWOOT_ERROR";

export function chatwootError(code: ChatwootErrorCode, message: string) {
  return new ConvexError({ code, message });
}

export function isChatwootNotFound(error: unknown): boolean {
  return error instanceof ConvexError && asRecord(error.data)?.code === "CHATWOOT_NOT_FOUND";
}

export type ChatwootConfig = {
  configured: boolean;
  /**
   * `CHATWOOT_SEND_ENABLED=true` libera o que muda o Chatwoot (editar contato, responder, marcar
   * como lida). Sem ela o ambiente só lê: dev, preview e staging não respondem
   * cliente de verdade nem mexem no "não lidas" de quem atende.
   */
  sendEnabled: boolean;
  baseUrl: string;
  accountId: string;
};

export function chatwootConfig(): ChatwootConfig {
  const token = env.CHATWOOT_API_TOKEN?.trim();
  const baseUrl = (env.CHATWOOT_BASE_URL?.trim() || DEFAULT_CHATWOOT_BASE_URL).replace(
    /\/+$/,
    ""
  );
  const accountId = env.CHATWOOT_ACCOUNT_ID?.trim() || DEFAULT_CHATWOOT_ACCOUNT_ID;
  const sendEnabled = env.CHATWOOT_SEND_ENABLED?.trim().toLowerCase() === "true";
  return { configured: Boolean(token), sendEnabled, baseUrl, accountId };
}

export const SEND_DISABLED_MESSAGE =
  "Envio desligado neste ambiente: defina CHATWOOT_SEND_ENABLED=true no Convex para responder.";

export function requireSendEnabled() {
  if (!chatwootConfig().sendEnabled) {
    throw chatwootError("CHATWOOT_SEND_DISABLED", SEND_DISABLED_MESSAGE);
  }
}

function requireToken(): { token: string; baseUrl: string; accountId: string } {
  const config = chatwootConfig();
  const token = env.CHATWOOT_API_TOKEN?.trim();
  if (!token || !config.configured) {
    throw chatwootError(
      "CHATWOOT_NOT_CONFIGURED",
      "Chatwoot não configurado neste ambiente (CHATWOOT_API_TOKEN)."
    );
  }
  return { token, baseUrl: config.baseUrl, accountId: config.accountId };
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

export function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function asBoolean(value: unknown): boolean {
  return value === true;
}

/** Chatwoot mistura segundos Unix, milissegundos e ISO. */
export function chatwootTimestamp(value: unknown): number | null {
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const n = asNumber(value);
  if (n === null) return null;
  return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
}

const REQUEST_TIMEOUT_MS = 15_000;

/** A API do Chatwoot responde em inglês (e o Cloudflare, em HTML); a tela recebe pt-BR. */
function chatwootStatusMessage(status: number, detail: string | null): string {
  if (status === 401) return "O Chatwoot recusou o token (CHATWOOT_API_TOKEN inválido ou revogado).";
  if (status === 403) return "O Chatwoot negou o acesso (permissão do token ou bloqueio na rede).";
  if (status === 404) return "Conversa ou conta não encontrada no Chatwoot.";
  if (status === 429) return "O Chatwoot limitou as requisições. Tente de novo em instantes.";
  if (status >= 500) return "O Chatwoot está fora do ar ou com erro. Tente de novo em instantes.";
  const base = `O Chatwoot recusou a operação (HTTP ${status}).`;
  return detail ? `${base} Detalhe: ${detail.slice(0, 200)}` : base;
}

// A ETag volta do navegador: só entra no cabeçalho com a forma de uma.
const ETAG = /^(?:W\/)?"[\w+/=:.-]{1,128}"$/;

type ChatwootRequest = {
  method?: string;
  body?: unknown;
  query?: Record<string, string | number | undefined>;
};

export async function chatwootFetch(path: string, init?: ChatwootRequest): Promise<unknown> {
  return (await chatwootRequest(path, init)).parsed;
}

/** Com `etag`, o Chatwoot responde 304 sem corpo se nada mudou (`unchanged`). */
export async function chatwootRequest(
  path: string,
  init?: ChatwootRequest & { etag?: string }
): Promise<{ parsed: unknown; etag: string | null; unchanged: boolean }> {
  const { token, baseUrl, accountId } = requireToken();
  const url = new URL(`${baseUrl}/api/v1/accounts/${encodeURIComponent(accountId)}${path}`);
  for (const [key, value] of Object.entries(init?.query ?? {})) {
    if (value === undefined || value === "") continue;
    url.searchParams.set(key, String(value));
  }
  const headers: Record<string, string> = {
    api_access_token: token,
    Accept: "application/json",
  };
  const etag = init?.etag && ETAG.test(init.etag) ? init.etag : null;
  if (etag) headers["If-None-Match"] = etag;
  let body: string | undefined;
  if (init?.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.body);
  }
  let response: Response;
  let text: string;
  try {
    response = await fetch(url.toString(), {
      method: init?.method ?? "GET",
      headers,
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    text = await response.text();
  } catch {
    throw chatwootError(
      "CHATWOOT_ERROR",
      "Não foi possível falar com o Chatwoot (rede ou tempo esgotado). Tente de novo."
    );
  }
  if (etag && response.status === 304) {
    return { parsed: null, etag, unchanged: true };
  }
  let parsed: unknown = null;
  let isJson = false;
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
      isJson = true;
    } catch {
      parsed = null;
    }
  }
  if (!response.ok) {
    const record = isJson ? asRecord(parsed) : null;
    const detail = asString(record?.error) ?? asString(record?.message);
    throw chatwootError(
      response.status === 404 ? "CHATWOOT_NOT_FOUND" : "CHATWOOT_ERROR",
      chatwootStatusMessage(response.status, detail)
    );
  }
  if (text && !isJson) {
    throw chatwootError("CHATWOOT_ERROR", "O Chatwoot respondeu algo que não é JSON.");
  }
  return { parsed, etag: response.headers.get("ETag"), unchanged: false };
}
