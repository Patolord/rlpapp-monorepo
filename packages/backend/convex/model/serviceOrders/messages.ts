import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { ruleViolation } from "../../lib/domainErrors";
import { cleanBlock } from "./input";
import { currentReaders, notifyOrder, officeContacts } from "./notices";
import { loadVisibleOrder, orderLabel, userName, type UserNames } from "./orders";

// Conversa da OS: escritório e técnico falam sobre aquela visita.

const MESSAGE_LIMIT = 200;

export const messageRowValidator = v.object({
  _id: v.id("serviceOrderMessages"),
  authorName: v.string(),
  mine: v.boolean(),
  text: v.string(),
  createdAt: v.number(),
});

/** Últimas mensagens, da mais antiga para a mais nova. */
export async function listMessages(
  ctx: QueryCtx,
  user: Doc<"users">,
  orderId: Id<"serviceOrders">
): Promise<Infer<typeof messageRowValidator>[]> {
  await loadVisibleOrder(ctx, user, orderId);
  const messages = await ctx.db
    .query("serviceOrderMessages")
    .withIndex("by_orderId", (q) => q.eq("orderId", orderId))
    .order("desc")
    .take(MESSAGE_LIMIT);
  const names: UserNames = new Map();
  const rows = [];
  for (const message of messages.reverse()) {
    rows.push({
      _id: message._id,
      authorName: await userName(ctx, names, message.authorId),
      mine: message.authorId === user._id,
      text: message.text,
      createdAt: message.createdAt,
    });
  }
  return rows;
}

/**
 * Quem recebe: o técnico e quem já escreveu na conversa e ainda pode abrir a OS.
 * Se não sobrar ninguém além do autor, quem responde por ela no escritório.
 */
async function messageRecipients(
  ctx: QueryCtx,
  author: Doc<"users">,
  order: Doc<"serviceOrders">
): Promise<Id<"users">[]> {
  const previous = await ctx.db
    .query("serviceOrderMessages")
    .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
    .order("desc")
    .take(MESSAGE_LIMIT);
  const people = new Set(previous.map((message) => message.authorId));
  if (order.technicianId) people.add(order.technicianId);
  people.delete(author._id);
  const readers = await currentReaders(ctx, order, people);
  return readers.length > 0 ? readers : await officeContacts(ctx, order, author._id);
}

export async function sendMessage(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { orderId: Id<"serviceOrders">; text: string }
): Promise<Id<"serviceOrderMessages">> {
  const order = await loadVisibleOrder(ctx, user, input.orderId);
  const text = cleanBlock(input.text, 2000, "Mensagem");
  if (!text) throw ruleViolation("Escreva a mensagem");
  const recipients = await messageRecipients(ctx, user, order);
  const messageId = await ctx.db.insert("serviceOrderMessages", {
    orderId: order._id,
    authorId: user._id,
    text,
    createdAt: Date.now(),
  });
  await notifyOrder(
    ctx,
    order,
    recipients,
    { kind: "N21", title: orderLabel(order), body: `${user.name}: ${text}` },
    user._id
  );
  return messageId;
}
