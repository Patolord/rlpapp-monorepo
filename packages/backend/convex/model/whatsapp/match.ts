import {
  brazilianPhoneKeys,
  canonicalBrazilianPhone,
  phonesMatch,
} from "@rlpapp/shared/whatsapp/phone";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { isProjectArchived } from "../engineering/projects";

const MATCH_SCAN_LIMIT = 3000;

export type PhoneMatch = {
  customer: Doc<"customers">;
  contact: Doc<"customerContacts"> | null;
  phone: string;
};

export async function findLinkByConversation(
  ctx: QueryCtx,
  conversationId: number
) {
  return await ctx.db
    .query("whatsappConversationLinks")
    .withIndex("by_conversation", (q) => q.eq("chatwootConversationId", conversationId))
    .unique();
}

// Uma sugestão também revela o vínculo da outra conversa.
async function firstVisibleLink(
  links: AsyncIterable<Doc<"whatsappConversationLinks">>,
  allowedInboxIds: number[] | null
) {
  for await (const link of links) {
    if (
      !allowedInboxIds ||
      (link.chatwootInboxId != null && allowedInboxIds.includes(link.chatwootInboxId))
    ) {
      return link;
    }
  }
  return null;
}

export async function findLinkByContact(
  ctx: QueryCtx,
  contactId: number,
  allowedInboxIds: number[] | null
) {
  const links = ctx.db
    .query("whatsappConversationLinks")
    .withIndex("by_contact", (q) => q.eq("chatwootContactId", contactId))
    .order("desc");
  return await firstVisibleLink(links, allowedInboxIds);
}

export async function findLinkByPhone(
  ctx: QueryCtx,
  phone: string,
  allowedInboxIds: number[] | null
) {
  const canonical = canonicalBrazilianPhone(phone);
  if (!canonical) return null;
  const links = ctx.db
    .query("whatsappConversationLinks")
    .withIndex("by_phone", (q) => q.eq("phoneNormalized", canonical))
    .order("desc");
  return await firstVisibleLink(links, allowedInboxIds);
}

export async function findCustomerByPhone(
  ctx: QueryCtx,
  phone: string
): Promise<PhoneMatch | null> {
  const keys = new Set(brazilianPhoneKeys(phone));
  if (keys.size === 0) return null;

  const customers = await ctx.db.query("customers").take(MATCH_SCAN_LIMIT);
  for (const customer of customers) {
    if (customer.archivedAt || !customer.active) continue;
    if (customer.phone && phonesMatch(customer.phone, phone)) {
      return { customer, contact: null, phone: customer.phone };
    }
  }

  const contacts = await ctx.db.query("customerContacts").take(MATCH_SCAN_LIMIT);
  for (const contact of contacts) {
    if (contact.active === false || !contact.phone) continue;
    if (!phonesMatch(contact.phone, phone)) continue;
    const customer = await ctx.db.get("customers", contact.customerId);
    if (!customer || customer.archivedAt || !customer.active) continue;
    return { customer, contact, phone: contact.phone };
  }
  return null;
}

export async function listProjectsForCustomer(
  ctx: QueryCtx,
  customerId: Id<"customers">
) {
  // Lista completa: a obra só é sugerida sozinha quando é de fato a única ativa.
  // eslint-disable-next-line @convex-dev/no-collect-in-query -- um cliente tem poucas dezenas de obras
  const projects = await ctx.db
    .query("projects")
    .withIndex("by_customer", (q) => q.eq("customerId", customerId))
    .collect();
  return projects.filter((project) => !isProjectArchived(project));
}

/** Também encontra a pessoa quando o cliente veio de um vínculo ou do telefone geral. */
export async function findContactForCustomer(
  ctx: QueryCtx,
  customerId: Id<"customers">,
  phone: string
) {
  const contacts = ctx.db.query("customerContacts")
    .withIndex("by_customer", (q) => q.eq("customerId", customerId));
  for await (const contact of contacts) {
    if (contact.active !== false && phonesMatch(contact.phone, phone)) return contact;
  }
  return null;
}
