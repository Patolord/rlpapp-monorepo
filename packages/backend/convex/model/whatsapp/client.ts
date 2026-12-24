import { digitsOnly } from "@rlpapp/shared/whatsapp/phone";
import {
  asArray,
  asBoolean,
  asNumber,
  asRecord,
  asString,
  chatwootConfig,
  chatwootError,
  chatwootFetch,
  chatwootRequest,
  chatwootTimestamp,
  requireSendEnabled,
} from "./request";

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
  company: string | null;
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
  status: string | null;
  errorMessage: string | null;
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
  /** Aberta e com a última palavra do cliente: quem atende deve uma resposta. */
  awaitingReply: boolean;
  canReply: boolean;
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
    company: asString(asRecord(row?.additional_attributes)?.company_name),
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
  const contentAttributes = asRecord(row?.content_attributes);
  return {
    id,
    content: asString(row?.content),
    messageType: parseMessageType(row?.message_type),
    contentType: asString(row?.content_type),
    createdAt: chatwootTimestamp(row?.created_at),
    private: asBoolean(row?.private),
    status: asString(row?.status),
    errorMessage: asString(contentAttributes?.external_error),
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
  // `messages` traz só a última mensagem, que pode ser atividade ("conversa
  // atribuída a ..."); `last_non_activity_message` é a última de verdade.
  const listed = asArray(row?.messages)
    .map(parseMessage)
    .filter((item): item is ChatwootMessage => item !== null && item.messageType !== "activity");
  const lastMessage =
    parseMessage(row?.last_non_activity_message) ?? listed[listed.length - 1] ?? null;
  const status = asString(row?.status) ?? "open";
  // O Chatwoot manda 0 quando ninguém está esperando.
  const waitingSince = chatwootTimestamp(row?.waiting_since) || null;
  return {
    id,
    inboxId: asNumber(row?.inbox_id),
    status,
    unreadCount: asNumber(row?.unread_count) ?? 0,
    createdAt: chatwootTimestamp(row?.created_at),
    lastActivityAt: chatwootTimestamp(row?.last_activity_at) ?? chatwootTimestamp(row?.timestamp),
    waitingSince,
    awaitingReply:
      status === "open" &&
      (waitingSince !== null || (lastMessage?.messageType === "incoming" && !lastMessage.private)),
    canReply: row?.can_reply !== false,
    sender: parseSender(meta?.sender ?? row?.meta),
    lastMessage,
  };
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

export async function getConversation(conversationId: number): Promise<ChatwootConversation> {
  const conversation = parseConversation(await chatwootFetch(`/conversations/${conversationId}`));
  if (!conversation || conversation.id !== conversationId) {
    throw chatwootError("CHATWOOT_ERROR", "O Chatwoot não devolveu a conversa.");
  }
  return conversation;
}

type ConversationListInput = { inboxId?: number; status?: string; page?: number };

const conversationListQuery = (input: ConversationListInput) => ({
  status: input.status && input.status !== "all" ? input.status : "all",
  assignee_type: "all",
  inbox_id: input.inboxId,
  page: input.page ?? 1,
});

export async function listConversations(
  input: ConversationListInput
): Promise<ChatwootConversationList> {
  const query = conversationListQuery(input);
  return parseConversationList(await chatwootFetch("/conversations", { query }), input);
}

/** O que o Chatwoot respondeu desta vez, ou `list: null` se é igual à resposta de `etag`. */
export async function listConversationsSince(
  input: ConversationListInput,
  etag: string | undefined
): Promise<{ list: ChatwootConversationList | null; etag: string | null }> {
  const query = conversationListQuery(input);
  const response = await chatwootRequest("/conversations", { query, etag });
  return {
    list: response.unchanged ? null : parseConversationList(response.parsed, input),
    etag: response.etag,
  };
}

function parseConversationList(
  parsed: unknown,
  input: ConversationListInput
): ChatwootConversationList {
  const record = asRecord(parsed);
  const data = asRecord(record?.data) ?? record;
  const meta = asRecord(data?.meta) ?? asRecord(record?.meta);
  const conversations = filterConversations(
    payloadOf(parsed)
      .map(parseConversation)
      .filter((item): item is ChatwootConversation => item !== null),
    input
  );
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

/** Só o total, sem baixar as conversas; um Chatwoot sem `/meta` responde pela lista. */
export async function countConversations(input: {
  inboxId: number;
  status: string;
}): Promise<number> {
  try {
    const parsed = asRecord(
      await chatwootFetch("/conversations/meta", {
        query: { status: input.status, inbox_id: input.inboxId },
      })
    );
    const count = asNumber(asRecord(parsed?.meta)?.all_count);
    if (count !== null) return count;
  } catch {
    // Segue para a lista, que devolve o erro de verdade se o Chatwoot estiver fora.
  }
  const { conversations, meta } = await listConversations({ ...input, page: 1 });
  return Math.max(meta.allCount ?? 0, conversations.length);
}

function filterConversations(
  conversations: ChatwootConversation[],
  input: { inboxId?: number; status?: string }
) {
  return conversations.filter(
    (row) =>
      (input.inboxId == null || row.inboxId === input.inboxId) &&
      (!input.status || input.status === "all" || row.status === input.status)
  );
}

// O Chatwoot pagina a lista em 25 conversas.
export const CHATWOOT_CONVERSATIONS_PAGE_SIZE = 25;
const SEARCH_CONTACT_LIMIT = 10;

/** Telefone digitado com pontuação vira só dígitos, como o Chatwoot guarda (+55…). */
function contactSearchTerm(search: string): string {
  const digits = digitsOnly(search);
  return /^[\d\s()+\-.]+$/.test(search) && digits.length >= 4 ? digits : search;
}

/**
 * Busca por nome ou telefone do contato. `/conversations/search` procura no
 * texto das mensagens, então a busca passa pelos contatos
 * (`/contacts/search`: nome, e-mail, telefone) e lista as conversas de cada um.
 */
export async function searchConversations(input: {
  search: string;
  inboxId?: number;
  status?: string;
}): Promise<ChatwootConversation[]> {
  const contacts = payloadOf(
    await chatwootFetch("/contacts/search", {
      query: { q: contactSearchTerm(input.search.trim()), page: 1 },
    })
  )
    .map((row) => asNumber(asRecord(row)?.id))
    .filter((id): id is number => id !== null)
    .slice(0, SEARCH_CONTACT_LIMIT);
  const perContact = await Promise.all(
    contacts.map(async (contactId) =>
      payloadOf(await chatwootFetch(`/contacts/${contactId}/conversations`))
        .map(parseConversation)
        .filter((item): item is ChatwootConversation => item !== null)
    )
  );
  const byId = new Map<number, ChatwootConversation>();
  for (const row of perContact.flat()) byId.set(row.id, row);
  return filterConversations([...byId.values()], input).sort(
    (a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0)
  );
}

// O Chatwoot devolve as mensagens em páginas de 20 (as mais recentes, ou as anteriores a `before`).
const CHATWOOT_MESSAGES_PAGE_SIZE = 20;

type MessagePage = { messages: ChatwootMessage[]; hasOlder: boolean };

export async function listMessages(conversationId: number, before?: number): Promise<MessagePage> {
  const path = `/conversations/${conversationId}/messages`;
  return parseMessagePage(await chatwootFetch(path, { query: { before } }));
}

/** As mais recentes, ou `page: null` se são iguais à resposta de `etag`. */
export async function listMessagesSince(
  conversationId: number,
  etag: string | undefined
): Promise<{ page: MessagePage | null; etag: string | null }> {
  const response = await chatwootRequest(`/conversations/${conversationId}/messages`, { etag });
  return {
    page: response.unchanged ? null : parseMessagePage(response.parsed),
    etag: response.etag,
  };
}

function parseMessagePage(parsed: unknown): MessagePage {
  const record = asRecord(parsed);
  const payload = record?.payload;
  const messagesRaw = Array.isArray(payload)
    ? payload
    : asArray(asRecord(payload)?.messages ?? record?.messages);
  const messages = messagesRaw
    .map(parseMessage)
    .filter((item): item is ChatwootMessage => item !== null)
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  return {
    messages,
    hasOlder: messagesRaw.length >= CHATWOOT_MESSAGES_PAGE_SIZE,
  };
}

async function postMessage(
  conversationId: number,
  message: { content: string; template_params?: unknown }
): Promise<ChatwootMessage> {
  requireSendEnabled();
  const parsed = await chatwootFetch(`/conversations/${conversationId}/messages`, {
    method: "POST",
    body: {
      ...message,
      message_type: "outgoing",
      private: false,
    },
  });
  const record = asRecord(parsed);
  const sent = parseMessage(record?.payload ?? parsed);
  if (!sent) {
    throw chatwootError("CHATWOOT_ERROR", "O Chatwoot não devolveu a mensagem enviada.");
  }
  return sent;
}

export async function sendMessage(
  conversationId: number,
  content: string
): Promise<ChatwootMessage> {
  return await postMessage(conversationId, { content });
}

/** Botão fixo do modelo; `target` é o link ou o telefone que ele abre. */
export type ChatwootTemplateButton = { label: string; target: string | null };

export type ChatwootInboxTemplate = {
  name: string;
  language: string;
  category: string;
  status: string;
  headerFormat: string | null;
  header: string | null;
  body: string | null;
  footer: string | null;
  buttons: ChatwootTemplateButton[];
  /** Tem parte que o rlpapp não preenche nem mostra: botão variável, código, carrossel. */
  hasUnsupportedPart: boolean;
};

const TEMPLATE_PARTS = new Set(["HEADER", "BODY", "FOOTER", "BUTTONS"]);

/** null quando o botão pede um valor no envio ou é de um tipo que a prévia não representa. */
function parseTemplateButton(value: unknown): ChatwootTemplateButton | null {
  const row = asRecord(value);
  const label = asString(row?.text);
  if (!label) return null;
  switch (asString(row?.type)?.toUpperCase() ?? "") {
    case "QUICK_REPLY":
      return { label, target: null };
    case "PHONE_NUMBER": {
      const target = asString(row?.phone_number);
      return target ? { label, target } : null;
    }
    case "URL": {
      const target = asString(row?.url);
      return target && !target.includes("{{") ? { label, target } : null;
    }
    default:
      return null;
  }
}

function parseTemplate(value: unknown): ChatwootInboxTemplate | null {
  const row = asRecord(value);
  const name = asString(row?.name);
  const language = asString(row?.language);
  if (!name || !language) return null;
  const components = asArray(row?.components).map(asRecord);
  const component = (type: string) =>
    components.find((item) => asString(item?.type)?.toUpperCase() === type);
  const header = component("HEADER");
  const buttons = asArray(component("BUTTONS")?.buttons).map(parseTemplateButton);
  return {
    name,
    language,
    category: asString(row?.category)?.toUpperCase() ?? "",
    status: asString(row?.status)?.toUpperCase() ?? "",
    headerFormat: header ? (asString(header.format)?.toUpperCase() ?? "TEXT") : null,
    header: asString(header?.text),
    body: asString(component("BODY")?.text),
    footer: asString(component("FOOTER")?.text),
    buttons: buttons.filter((item): item is ChatwootTemplateButton => item !== null),
    hasUnsupportedPart:
      buttons.includes(null) ||
      components.some((item) => !TEMPLATE_PARTS.has(asString(item?.type)?.toUpperCase() ?? "")),
  };
}

/** Modelos da Meta que o Chatwoot sincronizou para a linha, em qualquer situação. */
export async function listInboxTemplates(inboxId: number): Promise<ChatwootInboxTemplate[]> {
  const parsed = asRecord(await chatwootFetch(`/inboxes/${inboxId}`));
  const inbox = asRecord(parsed?.payload) ?? parsed;
  return asArray(inbox?.message_templates)
    .map(parseTemplate)
    .filter((item): item is ChatwootInboxTemplate => item !== null);
}

export async function sendTemplateMessage(
  conversationId: number,
  template: {
    content: string;
    name: string;
    category: string;
    language: string;
    body: Record<string, string>;
  }
): Promise<ChatwootMessage> {
  return await postMessage(conversationId, {
    content: template.content,
    template_params: {
      name: template.name,
      category: template.category,
      language: template.language,
      processed_params: { body: template.body },
    },
  });
}

/** Zera o "não lidas" da conversa para o dono do token. Sem envio liberado, não faz nada. */
export async function markConversationSeen(conversationId: number): Promise<boolean> {
  if (!chatwootConfig().sendEnabled) return false;
  await chatwootFetch(`/conversations/${conversationId}/update_last_seen`, { method: "POST" });
  return true;
}

/** Altera somente os campos do perfil, preservando os demais atributos do contato. */
export async function updateChatwootContact(
  contactId: number,
  fields: { name: string; email: string; company: string }
) {
  requireSendEnabled();
  const path = `/contacts/${contactId}`;
  const result = asRecord(await chatwootFetch(path));
  const contact = asRecord(result?.payload) ?? result;
  if (asNumber(contact?.id) !== contactId) {
    throw chatwootError("CHATWOOT_ERROR", "O Chatwoot não devolveu o contato.");
  }
  await chatwootFetch(path, {
    method: "PUT",
    body: {
      name: fields.name.trim(),
      email: fields.email.trim() || null,
      additional_attributes: {
        ...asRecord(contact?.additional_attributes),
        company_name: fields.company.trim(),
      },
    },
  });
}

/**
 * Pede ao Chatwoot que mande a conversa por email (as mensagens trocadas com o
 * cliente, sem as notas internas). Sai pelo servidor de email do Chatwoot.
 */
export async function emailTranscript(conversationId: number, email: string): Promise<void> {
  requireSendEnabled();
  await chatwootFetch(`/conversations/${conversationId}/transcript`, {
    method: "POST",
    body: { email },
  });
}

/** Todas as conversas de um contato, da mais recente para a mais antiga. */
export async function listContactConversations(contactId: number): Promise<ChatwootConversation[]> {
  return payloadOf(await chatwootFetch(`/contacts/${contactId}/conversations`))
    .map(parseConversation)
    .filter((item): item is ChatwootConversation => item !== null)
    .sort((a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0));
}
