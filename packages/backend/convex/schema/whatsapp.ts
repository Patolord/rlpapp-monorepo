import { defineTable } from "convex/server";
import { v } from "convex/values";

export const whatsappTables = {
  // Vínculo, feito na tela, de uma conversa (e, se houver, do contato) do
  // Chatwoot com um cliente e/ou uma obra do rlpapp. Uma conversa tem no
  // máximo um vínculo; o mesmo contato pode aparecer em várias conversas. O
  // cliente achado só pelo telefone não é gravado: é calculado na consulta.
  whatsappConversationLinks: defineTable({
    chatwootConversationId: v.number(),
    chatwootContactId: v.optional(v.number()),
    phoneNormalized: v.optional(v.string()),
    customerId: v.optional(v.id("customers")),
    projectId: v.optional(v.id("projects")),
    linkedByUserId: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_conversation", ["chatwootConversationId"])
    .index("by_contact", ["chatwootContactId"])
    .index("by_phone", ["phoneNormalized"])
    .index("by_customer", ["customerId"])
    .index("by_project", ["projectId"]),
};
