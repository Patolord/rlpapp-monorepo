import { ConvexError } from "convex/values";
import { env } from "../../_generated/server";

export const DEFAULT_CHATWOOT_BASE_URL = "https://chatwoot.upcraftcrew.com";
export const DEFAULT_CHATWOOT_ACCOUNT_ID = "4";

type ChatwootErrorCode = "CHATWOOT_NOT_CONFIGURED" | "CHATWOOT_ERROR";

export function chatwootError(code: ChatwootErrorCode, message: string) {
  return new ConvexError({ code, message });
}

export type ChatwootConfig = {
  configured: boolean;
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
  return { configured: Boolean(token), baseUrl, accountId };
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

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asBoolean(value: unknown): boolean {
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

export type ChatwootInbox = {
  id: number;
  name: string;
  channelType: string | null;
  phoneNumber: string | null;
};

export type ChatwootSender = {
  id: number | null;
  name: string | null;
  phoneNumber: string | null;
  email: string | null;
  thumbnail: string | null;
};

export type ChatwootAttachment = {
  id: number | null;
  fileType: string | null;
  dataUrl: string | null;
  fileSize: number | null;
  extension: string | null;
};

export type ChatwootMessage = {
  id: number;
  content: string | null;
  messageType: "incoming" | "outgoing" | "activity" | "template";
  contentType: string | null;
  createdAt: number | null;
  private: boolean;
  attachments: ChatwootAttachment[];
};

export type ChatwootConversation = {
  id: number;
  inboxId: number | null;
  status: string;
  unreadCount: number;
  createdAt: number | null;
  lastActivityAt: number | null;
  waitingSince: number | null;
  sender: ChatwootSender;
  lastMessage: ChatwootMessage | null;
};

export type ChatwootConversationList = {
  conversations: ChatwootConversation[];
  meta: {
    mineCount: number | null;
    unassignedCount: number | null;
    assignedCount: number | null;
    allCount: number | null;
  };
};

function parseInbox(value: unknown): ChatwootInbox | null {
  const row = asRecord(value);
  const id = asNumber(row?.id);
  const name = asString(row?.name);
  if (id === null || !name) return null;
  return {
    id,
    name,
    channelType: asString(row?.channel_type),
    phoneNumber: asString(row?.phone_number),
  };
}

function parseSender(value: unknown): ChatwootSender {
  const row = asRecord(value);
  return {
    id: asNumber(row?.id),
    name: asString(row?.name),
    phoneNumber: asString(row?.phone_number) ?? asString(row?.identifier),
    email: asString(row?.email),
    thumbnail: asString(row?.thumbnail),
  };
}

function parseAttachment(value: unknown): ChatwootAttachment | null {
  const row = asRecord(value);
  if (!row) return null;
  return {
    id: asNumber(row.id),
    fileType: asString(row.file_type),
    dataUrl: asString(row.data_url),
    fileSize: asNumber(row.file_size),
    extension: asString(row.extension),
  };
}

function parseMessageType(
  value: unknown
): ChatwootMessage["messageType"] {
  if (value === 0 || value === "incoming") return "incoming";
  if (value === 1 || value === "outgoing") return "outgoing";
  if (value === 2 || value === "activity") return "activity";
  if (value === 3 || value === "template") return "template";
  return "activity";
}

function parseMessage(value: unknown): ChatwootMessage | null {
  const row = asRecord(value);
  const id = asNumber(row?.id);
  if (id === null) return null;
  return {
    id,
    content: asString(row?.content),
    messageType: parseMessageType(row?.message_type),
    contentType: asString(row?.content_type),
    createdAt: chatwootTimestamp(row?.created_at),
    private: asBoolean(row?.private),
    attachments: asArray(row?.attachments)
      .map(parseAttachment)
      .filter((item): item is ChatwootAttachment => item !== null),
  };
}

function parseConversation(value: unknown): ChatwootConversation | null {
  const row = asRecord(value);
  const id = asNumber(row?.id);
  if (id === null) return null;
  const meta = asRecord(row?.meta);
  const messages = asArray(row?.messages).map(parseMessage).filter((item): item is ChatwootMessage => item !== null);
  const lastFromList = messages.length > 0 ? messages[messages.length - 1] : null;
  return {
    id,
    inboxId: asNumber(row?.inbox_id),
    status: asString(row?.status) ?? "open",
    unreadCount: asNumber(row?.unread_count) ?? 0,
    createdAt: chatwootTimestamp(row?.created_at),
    lastActivityAt: chatwootTimestamp(row?.last_activity_at) ?? chatwootTimestamp(row?.timestamp),
    waitingSince: chatwootTimestamp(row?.waiting_since),
    sender: parseSender(meta?.sender ?? row?.meta),
    lastMessage: lastFromList,
  };
}

async function chatwootFetch(
  path: string,
  init?: { method?: string; body?: unknown; query?: Record<string, string | number | undefined> }
): Promise<unknown> {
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
  let body: string | undefined;
  if (init?.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.body);
  }
  const response = await fetch(url.toString(), {
    method: init?.method ?? "GET",
    headers,
    body,
  });
  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = { message: text };
    }
  }
  if (!response.ok) {
    const record = asRecord(parsed);
    const message =
      asString(record?.error) ??
      asString(record?.message) ??
      `Chatwoot respondeu ${response.status}`;
    throw chatwootError("CHATWOOT_ERROR", message);
  }
  return parsed;
}

function payloadOf(value: unknown): unknown[] {
  const record = asRecord(value);
  if (!record) return asArray(value);
  if (Array.isArray(record.payload)) return record.payload;
  const data = asRecord(record.data);
  if (data && Array.isArray(data.payload)) return data.payload;
  return [];
}

export async function listInboxes(): Promise<ChatwootInbox[]> {
  const parsed = await chatwootFetch("/inboxes");
  return payloadOf(parsed)
    .map(parseInbox)
    .filter((item): item is ChatwootInbox => item !== null);
}

export async function listConversations(input: {
  inboxId?: number;
  status?: string;
  search?: string;
  page?: number;
}): Promise<ChatwootConversationList> {
  const search = input.search?.trim();
  const parsed = search
    ? await chatwootFetch("/conversations/search", {
        query: {
          q: search,
          page: input.page ?? 1,
        },
      })
    : await chatwootFetch("/conversations", {
        query: {
          status: input.status && input.status !== "all" ? input.status : "all",
          assignee_type: "all",
          inbox_id: input.inboxId,
          page: input.page ?? 1,
        },
      });
  const record = asRecord(parsed);
  const data = asRecord(record?.data) ?? record;
  const meta = asRecord(data?.meta) ?? asRecord(record?.meta);
  let conversations = payloadOf(parsed)
    .map(parseConversation)
    .filter((item): item is ChatwootConversation => item !== null);
  if (input.inboxId != null) {
    conversations = conversations.filter((row) => row.inboxId === input.inboxId);
  }
  if (input.status && input.status !== "all") {
    conversations = conversations.filter((row) => row.status === input.status);
  }
  return {
    conversations,
    meta: {
      mineCount: asNumber(meta?.mine_count),
      unassignedCount: asNumber(meta?.unassigned_count),
      assignedCount: asNumber(meta?.assigned_count),
      allCount: asNumber(meta?.all_count),
    },
  };
}

export async function listMessages(conversationId: number): Promise<{
  conversation: ChatwootConversation | null;
  messages: ChatwootMessage[];
}> {
  const parsed = await chatwootFetch(`/conversations/${conversationId}/messages`);
  const record = asRecord(parsed);
  const payload = record?.payload;
  let messagesRaw: unknown[] = [];
  let conversationRaw: unknown = null;
  if (Array.isArray(payload)) {
    messagesRaw = payload;
  } else {
    const payloadRecord = asRecord(payload);
    messagesRaw = asArray(payloadRecord?.messages ?? record?.messages);
    conversationRaw = payloadRecord ?? record;
  }
  const messages = messagesRaw
    .map(parseMessage)
    .filter((item): item is ChatwootMessage => item !== null)
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  return {
    conversation: parseConversation(conversationRaw),
    messages,
  };
}

export async function sendMessage(
  conversationId: number,
  content: string
): Promise<ChatwootMessage> {
  const parsed = await chatwootFetch(`/conversations/${conversationId}/messages`, {
    method: "POST",
    body: {
      content,
      message_type: "outgoing",
      private: false,
    },
  });
  const record = asRecord(parsed);
  const message = parseMessage(record?.payload ?? parsed);
  if (!message) {
    throw chatwootError("CHATWOOT_ERROR", "O Chatwoot não devolveu a mensagem enviada.");
  }
  return message;
}
