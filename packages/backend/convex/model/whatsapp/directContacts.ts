import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import type { ChatwootConversation } from "./client";

const MAX_DIRECT_CONTACTS = 2000;

export async function listDirectContactIds(ctx: QueryCtx): Promise<number[]> {
  const rows = await ctx.db.query("whatsappDirectContacts").take(MAX_DIRECT_CONTACTS);
  return rows.map((row) => row.chatwootContactId);
}

/** Quem é "Direto" não aparece como alguém que o escritório deixou esperando. */
export function markDirect(conversations: ChatwootConversation[], directIds: number[]) {
  const ids = new Set(directIds);
  return conversations.map((row) => {
    const direct = row.sender.id !== null && ids.has(row.sender.id);
    return { ...row, direct, awaitingReply: row.awaitingReply && !direct };
  });
}

export async function setContactDirect(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { chatwootContactId: number; direct: boolean }
): Promise<void> {
  const existing = await ctx.db
    .query("whatsappDirectContacts")
    .withIndex("by_contact", (q) => q.eq("chatwootContactId", input.chatwootContactId))
    .unique();
  if (input.direct === (existing !== null)) return;
  if (existing) await ctx.db.delete("whatsappDirectContacts", existing._id);
  else {
    await ctx.db.insert("whatsappDirectContacts", {
      chatwootContactId: input.chatwootContactId,
      markedByUserId: user._id,
      createdAt: Date.now(),
    });
  }
  await logAudit(ctx, user, {
    action: "update",
    tableName: "whatsappDirectContacts",
    recordId: String(input.chatwootContactId),
    entityLabel: `Contato ${input.chatwootContactId}`,
    details: input.direct ? "Contato marcado como direto" : "Contato deixou de ser direto",
  });
}
