import { v } from "convex/values";
import { projectStatus } from "../../schema/engineering";
import { inventoryRequestStatus } from "../../schema/inventory";
export const chatwootInboxValidator = v.object({
  id: v.number(),
  name: v.string(),
  channelType: v.union(v.string(), v.null()),
  phoneNumber: v.union(v.string(), v.null()),
});

export const chatwootSenderValidator = v.object({
  id: v.union(v.number(), v.null()),
  name: v.union(v.string(), v.null()),
  phoneNumber: v.union(v.string(), v.null()),
  email: v.union(v.string(), v.null()),
  company: v.union(v.string(), v.null()),
  thumbnail: v.union(v.string(), v.null()),
});

export const chatwootAttachmentValidator = v.object({
  id: v.union(v.number(), v.null()),
  fileType: v.union(v.string(), v.null()),
  dataUrl: v.union(v.string(), v.null()),
  fileSize: v.union(v.number(), v.null()),
  extension: v.union(v.string(), v.null()),
});

export const chatwootMessageValidator = v.object({
  id: v.number(),
  content: v.union(v.string(), v.null()),
  messageType: v.union(
    v.literal("incoming"),
    v.literal("outgoing"),
    v.literal("activity"),
    v.literal("template")
  ),
  contentType: v.union(v.string(), v.null()),
  createdAt: v.union(v.number(), v.null()),
  private: v.boolean(),
  // sent | delivered | read | failed | progress (WhatsApp); null quando o Chatwoot não informa.
  status: v.union(v.string(), v.null()),
  errorMessage: v.union(v.string(), v.null()),
  attachments: v.array(chatwootAttachmentValidator),
});

export const chatwootConversationValidator = v.object({
  id: v.number(),
  inboxId: v.union(v.number(), v.null()),
  status: v.string(),
  unreadCount: v.number(),
  createdAt: v.union(v.number(), v.null()),
  lastActivityAt: v.union(v.number(), v.null()),
  waitingSince: v.union(v.number(), v.null()),
  awaitingReply: v.boolean(),
  // false fora da janela de 24 h do WhatsApp: só modelo aprovado sai.
  canReply: v.boolean(),
  // Contato marcado como "Direto": fica fora de "aguardando retorno".
  direct: v.boolean(),
  sender: chatwootSenderValidator,
  lastMessage: v.union(chatwootMessageValidator, v.null()),
});

export const conversationListResultValidator = v.object({
  configured: v.boolean(),
  message: v.union(v.string(), v.null()),
  conversations: v.array(chatwootConversationValidator),
  hasMore: v.boolean(),
  meta: v.object({
    mineCount: v.union(v.number(), v.null()),
    unassignedCount: v.union(v.number(), v.null()),
    assignedCount: v.union(v.number(), v.null()),
    allCount: v.union(v.number(), v.null()),
  }),
});

/**
 * Versão da resposta do Chatwoot. A tela devolve no pedido seguinte, enquanto
 * não mexer no que recebeu; null quando não dá para comparar.
 */
const pollTag = v.union(v.string(), v.null());

/** A lista em relação ao que a tela já tem: um número é o id de uma conversa que não mudou. */
export const conversationChangesValidator = v.object({
  configured: v.boolean(),
  message: v.union(v.string(), v.null()),
  hasMore: v.boolean(),
  conversations: v.array(v.union(chatwootConversationValidator, v.number())),
  tag: pollTag,
});

export const messagesResultValidator = v.object({
  configured: v.boolean(),
  message: v.union(v.string(), v.null()),
  messages: v.array(chatwootMessageValidator),
  hasOlder: v.boolean(),
});

export const messageChangesValidator = messagesResultValidator.extend({ tag: pollTag });

export const inboxListResultValidator = v.object({
  configured: v.boolean(),
  sendEnabled: v.boolean(),
  message: v.union(v.string(), v.null()),
  // A linha do cadastro de quem pede: no máximo uma.
  inboxes: v.array(chatwootInboxValidator),
});

export const conversationStatusFilterValidator = v.union(
  v.literal("all"),
  v.literal("open"),
  v.literal("pending"),
  v.literal("snoozed"),
  v.literal("resolved")
);

export const metricsInboxValidator = v.object({
  inboxId: v.number(),
  inboxName: v.string(),
  openCount: v.number(),
  waitingCount: v.number(),
});

export const metricsResultValidator = v.object({
  configured: v.boolean(),
  message: v.union(v.string(), v.null()),
  openCount: v.number(),
  waitingCount: v.number(),
  pendingCount: v.number(),
  byInbox: v.array(metricsInboxValidator),
  // true quando havia mais conversas abertas do que as varridas: "aguardando"
  // e as contagens por linha cobrem só as mais recentes.
  partial: v.boolean(),
});

export const metricsChangesValidator = metricsResultValidator.extend({ tag: pollTag });

export const customerSummaryValidator = v.object({
  _id: v.id("customers"),
  name: v.string(),
  legalName: v.union(v.string(), v.null()),
  phone: v.union(v.string(), v.null()),
  email: v.union(v.string(), v.null()),
  taxId: v.union(v.string(), v.null()),
  address: v.union(v.string(), v.null()),
  notes: v.union(v.string(), v.null()),
  matchedContactId: v.union(v.id("customerContacts"), v.null()),
  matchedContactRole: v.union(v.string(), v.null()),
  matchedContactEmail: v.union(v.string(), v.null()),
  matchedContactName: v.union(v.string(), v.null()),
  matchedContactPhone: v.union(v.string(), v.null()),
});

export const projectOptionValidator = v.object({
  _id: v.id("projects"),
  name: v.string(),
  slug: v.string(),
  legacyNumber: v.union(v.number(), v.null()),
  status: v.union(projectStatus, v.null()),
  address: v.union(v.string(), v.null()),
  customerId: v.union(v.id("customers"), v.null()),
  customerName: v.union(v.string(), v.null()),
});

export const contractSummaryValidator = v.object({
  _id: v.id("contracts"),
  title: v.string(),
  contractNumber: v.union(v.string(), v.null()),
  direction: v.union(v.string(), v.null()),
  valueCents: v.number(),
  signedAt: v.union(v.number(), v.null()),
  projectId: v.union(v.id("projects"), v.null()),
});

export const medicaoSummaryValidator = v.object({
  _id: v.id("medicoes"),
  sequence: v.number(),
  description: v.union(v.string(), v.null()),
  amountCents: v.number(),
  status: v.string(),
  referenceDate: v.number(),
  receivedCents: v.union(v.number(), v.null()),
});

export const takeoffSummaryValidator = v.object({
  _id: v.id("takeoffs"),
  name: v.string(),
  status: v.union(v.string(), v.null()),
  publishedAt: v.union(v.number(), v.null()),
  totalCents: v.union(v.number(), v.null()),
  proposalNumber: v.union(v.string(), v.null()),
});

export const quoteSummaryValidator = v.object({
  _id: v.id("quoteProposals"),
  supplierName: v.union(v.string(), v.null()),
  receivedAt: v.number(),
  reference: v.union(v.string(), v.null()),
});

export const requestSummaryValidator = v.object({
  _id: v.id("inventoryRequests"),
  status: inventoryRequestStatus,
  /** O que a tela mostra: também "Enviado em parte", que não é gravado. */
  displayStatus: v.union(
    inventoryRequestStatus,
    v.literal("partially_sent"),
    v.literal("closed_short")
  ),
  createdAt: v.number(),
  notes: v.union(v.string(), v.null()),
});

export const projectHistoryValidator = v.object({
  project: projectOptionValidator,
  startDate: v.union(v.number(), v.null()),
  endDate: v.union(v.number(), v.null()),
  notes: v.union(v.string(), v.null()),
  // Cada seção vem null quando o usuário não tem a permissão que a lê no
  // resto do app (contratos.read, medicoes.read, suprimentos.read, estoque.read).
  contracts: v.union(v.array(contractSummaryValidator), v.null()),
  medicoes: v.union(v.array(medicaoSummaryValidator), v.null()),
  takeoffs: v.union(v.array(takeoffSummaryValidator), v.null()),
  quotes: v.union(v.array(quoteSummaryValidator), v.null()),
  requests: v.union(v.array(requestSummaryValidator), v.null()),
  contractTotalCents: v.union(v.number(), v.null()),
  paidTotalCents: v.union(v.number(), v.null()),
});

export const conversationLinkValidator = v.object({
  _id: v.id("whatsappConversationLinks"),
  chatwootConversationId: v.number(),
  budgetCardId: v.union(v.id("budgetCards"), v.null()),
  chatwootContactId: v.union(v.number(), v.null()),
  phoneNormalized: v.union(v.string(), v.null()),
  customerId: v.union(v.id("customers"), v.null()),
  projectId: v.union(v.id("projects"), v.null()),
});

export const conversationContextValidator = v.object({
  link: v.union(conversationLinkValidator, v.null()),
  customer: v.union(customerSummaryValidator, v.null()),
  matchKind: v.union(
    v.literal("link"),
    v.literal("contact"),
    v.literal("phone"),
    v.literal("none")
  ),
  projects: v.array(projectOptionValidator),
  history: v.union(projectHistoryValidator, v.null()),
  // Sem `cadastros.read` o cliente vem só com o nome; sem `obras.read`, sem
  // obras, dossiê nem busca e vínculo de obra.
  access: v.object({ customerDetails: v.boolean(), projects: v.boolean() }),
});
