import { defineTable } from "convex/server";
import { v } from "convex/values";

export const whatsappCaseStatus = v.union(v.literal("open"), v.literal("closed"));

export const whatsappCaseEventKind = v.union(
  v.literal("opened"),
  v.literal("transferred"),
  v.literal("updated"),
  v.literal("closed"),
  v.literal("reopened"),
  v.literal("order_created"),
  v.literal("customer_notified"),
  v.literal("emailed")
);

export const whatsappDraftTemplate = v.object({
  name: v.string(),
  language: v.string(),
  values: v.record(v.string(), v.string()),
});

export const whatsappTables = {
  // Vínculo, feito na tela, de uma conversa (e, se houver, do contato) do
  // Chatwoot com cliente, orçamento ou obra do rlpapp. Uma conversa tem no
  // máximo um vínculo; o mesmo contato pode aparecer em várias conversas. O
  // cliente achado só pelo telefone não é gravado: é calculado na consulta.
  whatsappConversationLinks: defineTable({
    chatwootConversationId: v.number(),
    chatwootInboxId: v.optional(v.number()),
    chatwootContactId: v.optional(v.number()),
    phoneNormalized: v.optional(v.string()),
    customerId: v.optional(v.id("customers")),
    budgetCardId: v.optional(v.id("budgetCards")),
    projectId: v.optional(v.id("projects")),
    // Proposta que alguém tirou da lista "Propostas" (retomar contato).
    followUpDismissedAt: v.optional(v.number()),
    linkedByUserId: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_conversation", ["chatwootConversationId"])
    .index("by_contact", ["chatwootContactId"])
    .index("by_phone", ["phoneNormalized"])
    .index("by_chatwootInboxId", ["chatwootInboxId"]),

  // Resposta que um agente (token rlp_) deixou pronta para uma conversa. Só uma
  // pessoa envia; a linha some quando ela responde ou descarta. Uma por conversa.
  whatsappReplyDrafts: defineTable({
    chatwootConversationId: v.number(),
    chatwootInboxId: v.number(),
    content: v.string(),
    // Fora das 24 h o texto não sai: o rascunho aponta o modelo e os campos.
    template: v.optional(whatsappDraftTemplate),
    // Por que o agente respondeu assim; o cliente não vê.
    note: v.optional(v.string()),
    // Última mensagem que o agente conhecia: chegou outra, o rascunho pode ter envelhecido.
    lastMessageId: v.optional(v.number()),
    createdByUserId: v.id("users"),
    agentTokenId: v.optional(v.id("agentTokens")),
    createdAt: v.number(),
  })
    .index("by_conversation", ["chatwootConversationId"])
    .index("by_chatwootInboxId", ["chatwootInboxId"]),

  // Contato do Chatwoot marcado como "Direto": conversa sem protocolo e fora
  // da contagem de quem aguarda retorno. A linha existe enquanto a marca vale.
  whatsappDirectContacts: defineTable({
    chatwootContactId: v.number(),
    markedByUserId: v.id("users"),
    createdAt: v.number(),
  }).index("by_contact", ["chatwootContactId"]),

  // Atendimento: o pedido com protocolo, responsável e prazo que alguém abriu a
  // partir de uma conversa. As linhas abrem outra conversa quando o cliente volta
  // depois de resolvida, então o atendimento acompanha o contato na linha: há no
  // máximo um em aberto por contato em cada linha.
  whatsappCases: defineTable({
    // Protocolo RLP-<year>-<number>; a numeração recomeça a cada ano.
    year: v.number(),
    number: v.number(),
    status: whatsappCaseStatus,
    subject: v.string(),
    // O que o responsável precisa saber: quem não atende a linha lê isto, não a conversa.
    summary: v.optional(v.string()),
    chatwootConversationId: v.number(),
    chatwootInboxId: v.optional(v.number()),
    chatwootContactId: v.optional(v.number()),
    contactName: v.optional(v.string()),
    contactPhone: v.optional(v.string()),
    customerId: v.optional(v.id("customers")),
    projectId: v.optional(v.id("projects")),
    assigneeId: v.id("users"),
    // Quem deixou com o responsável. Só quem recebeu de outra pessoa enxerga o
    // atendimento de uma linha que não atende.
    assignedByUserId: v.id("users"),
    dueAt: v.number(),
    // Quando o responsável foi avisado do prazo vencido; mudar prazo ou responsável zera.
    overdueNotifiedAt: v.optional(v.number()),
    serviceOrderId: v.optional(v.id("serviceOrders")),
    openedByUserId: v.id("users"),
    createdAt: v.number(),
    updatedAt: v.number(),
    closedAt: v.optional(v.number()),
    closedByUserId: v.optional(v.id("users")),
    resolution: v.optional(v.string()),
  })
    .index("by_year_and_number", ["year", "number"])
    .index("by_status_and_dueAt", ["status", "dueAt"])
    .index("by_assignee_and_status_and_dueAt", ["assigneeId", "status", "dueAt"])
    .index("by_status_and_closedAt", ["status", "closedAt"])
    .index("by_status_and_overdueNotifiedAt_and_dueAt", ["status", "overdueNotifiedAt", "dueAt"])
    .index("by_contact_and_status", ["chatwootContactId", "status"])
    .index("by_conversation_and_status", ["chatwootConversationId", "status"]),

  // Histórico do atendimento: quem fez o quê.
  whatsappCaseEvents: defineTable({
    caseId: v.id("whatsappCases"),
    kind: whatsappCaseEventKind,
    userId: v.id("users"),
    toUserId: v.optional(v.id("users")),
    note: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_caseId", ["caseId"]),
};
