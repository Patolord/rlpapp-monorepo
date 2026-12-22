import { formatProtocol } from "@rlpapp/shared/whatsapp/cases";
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { hasPermission } from "../../lib/rbac";
import { serviceOrderStatus } from "../../schema/serviceOrders";
import { whatsappCaseEventKind, whatsappCaseStatus } from "../../schema/whatsapp";
import { inboxScope, scopeAllowsInbox } from "./scope";

// Leitura dos atendimentos com protocolo e quem enxerga cada um.

const LIST_LIMIT = 300;
const MAX_EVENTS = 200;
const MAX_ACTIVE_USERS = 1000;

export const caseRowValidator = v.object({
  _id: v.id("whatsappCases"),
  protocol: v.string(),
  status: whatsappCaseStatus,
  subject: v.string(),
  chatwootConversationId: v.number(),
  chatwootInboxId: v.union(v.number(), v.null()),
  contactName: v.union(v.string(), v.null()),
  contactPhone: v.union(v.string(), v.null()),
  customerName: v.union(v.string(), v.null()),
  assigneeId: v.id("users"),
  assigneeName: v.string(),
  dueAt: v.number(),
  createdAt: v.number(),
  closedAt: v.union(v.number(), v.null()),
});
export type CaseRow = Infer<typeof caseRowValidator>;

export const caseDetailValidator = v.object({
  ...caseRowValidator.fields,
  summary: v.union(v.string(), v.null()),
  resolution: v.union(v.string(), v.null()),
  customer: v.union(
    v.object({ _id: v.id("customers"), name: v.string(), address: v.optional(v.string()) }),
    v.null()
  ),
  projectName: v.union(v.string(), v.null()),
  serviceOrder: v.union(
    v.object({ _id: v.id("serviceOrders"), number: v.number(), status: serviceOrderStatus }),
    v.null()
  ),
  events: v.array(
    v.object({
      _id: v.id("whatsappCaseEvents"),
      kind: whatsappCaseEventKind,
      userName: v.string(),
      toUserName: v.union(v.string(), v.null()),
      note: v.union(v.string(), v.null()),
      createdAt: v.number(),
    })
  ),
});
export type CaseDetail = Infer<typeof caseDetailValidator>;

/**
 * Quem atende a linha e o responsável que recebeu o atendimento de outra
 * pessoa. Ter aberto ou pegado para si não basta: quem sai da linha, inclusive
 * porque ela virou particular, deixa de ver.
 */
export function canSeeCase(user: Doc<"users">, row: Doc<"whatsappCases">): boolean {
  if (row.assigneeId === user._id && row.assignedByUserId !== user._id) return true;
  return scopeAllowsInbox(inboxScope(user), row.chatwootInboxId ?? null);
}

export async function loadCase(
  ctx: QueryCtx,
  user: Doc<"users">,
  caseId: Id<"whatsappCases">
): Promise<Doc<"whatsappCases">> {
  const row = await ctx.db.get("whatsappCases", caseId);
  if (!row || !canSeeCase(user, row)) {
    throw notFound("Atendimento não encontrado");
  }
  return row;
}

export function protocolOf(row: Pick<Doc<"whatsappCases">, "year" | "number">): string {
  return formatProtocol(row.year, row.number);
}

type Names = Map<Id<"users">, string>;

async function nameOf(ctx: QueryCtx, names: Names, userId: Id<"users">): Promise<string> {
  const cached = names.get(userId);
  if (cached !== undefined) return cached;
  const name = (await ctx.db.get("users", userId))?.name ?? "Usuário removido";
  names.set(userId, name);
  return name;
}

async function toRow(ctx: QueryCtx, row: Doc<"whatsappCases">, names: Names): Promise<CaseRow> {
  const customer = row.customerId ? await ctx.db.get("customers", row.customerId) : null;
  return {
    _id: row._id,
    protocol: protocolOf(row),
    status: row.status,
    subject: row.subject,
    chatwootConversationId: row.chatwootConversationId,
    chatwootInboxId: row.chatwootInboxId ?? null,
    contactName: row.contactName ?? null,
    contactPhone: row.contactPhone ?? null,
    customerName: customer?.name ?? null,
    assigneeId: row.assigneeId,
    assigneeName: await nameOf(ctx, names, row.assigneeId),
    dueAt: row.dueAt,
    createdAt: row.createdAt,
    closedAt: row.closedAt ?? null,
  };
}

/** Em aberto: o prazo mais próximo primeiro. Encerrados: os mais recentes primeiro. */
export async function listCases(
  ctx: QueryCtx,
  user: Doc<"users">,
  status: "open" | "closed"
): Promise<{ cases: CaseRow[]; truncated: boolean }> {
  const source =
    status === "open"
      ? ctx.db.query("whatsappCases").withIndex("by_status_and_dueAt", (q) => q.eq("status", "open"))
      : ctx.db
          .query("whatsappCases")
          .withIndex("by_status_and_closedAt", (q) => q.eq("status", "closed"))
          .order("desc");
  return await visibleRows(ctx, user, source);
}

/** Em aberto com a pessoa, sem o corte da fila geral, com o prazo mais próximo primeiro. */
export async function listMyCases(
  ctx: QueryCtx,
  user: Doc<"users">
): Promise<{ cases: CaseRow[]; truncated: boolean }> {
  const mine = ctx.db
    .query("whatsappCases")
    .withIndex("by_assignee_and_status_and_dueAt", (q) =>
      q.eq("assigneeId", user._id).eq("status", "open")
    );
  return await visibleRows(ctx, user, mine);
}

async function visibleRows(
  ctx: QueryCtx,
  user: Doc<"users">,
  source: AsyncIterable<Doc<"whatsappCases">>
): Promise<{ cases: CaseRow[]; truncated: boolean }> {
  const names: Names = new Map();
  const cases: CaseRow[] = [];
  for await (const row of source) {
    if (!canSeeCase(user, row)) continue;
    if (cases.length === LIST_LIMIT) return { cases, truncated: true };
    cases.push(await toRow(ctx, row, names));
  }
  return { cases, truncated: false };
}

export async function toCaseDetail(ctx: QueryCtx, row: Doc<"whatsappCases">): Promise<CaseDetail> {
  const names: Names = new Map();
  const customer = row.customerId ? await ctx.db.get("customers", row.customerId) : null;
  const project = row.projectId ? await ctx.db.get("projects", row.projectId) : null;
  const order = row.serviceOrderId ? await ctx.db.get("serviceOrders", row.serviceOrderId) : null;
  const events = await ctx.db
    .query("whatsappCaseEvents")
    .withIndex("by_caseId", (q) => q.eq("caseId", row._id))
    .order("desc")
    .take(MAX_EVENTS);
  const eventRows: CaseDetail["events"] = [];
  for (const event of events) {
    eventRows.push({
      _id: event._id,
      kind: event.kind,
      userName: await nameOf(ctx, names, event.userId),
      toUserName: event.toUserId ? await nameOf(ctx, names, event.toUserId) : null,
      note: event.note ?? null,
      createdAt: event.createdAt,
    });
  }
  return {
    ...(await toRow(ctx, row, names)),
    summary: row.summary ?? null,
    resolution: row.resolution ?? null,
    customer: customer
      ? { _id: customer._id, name: customer.name, address: customer.address }
      : null,
    projectName: project?.name ?? null,
    serviceOrder: order ? { _id: order._id, number: order.number, status: order.status } : null,
    events: eventRows,
  };
}

export async function getCaseDetail(
  ctx: QueryCtx,
  user: Doc<"users">,
  caseId: Id<"whatsappCases">
): Promise<CaseDetail | null> {
  const row = await ctx.db.get("whatsappCases", caseId);
  if (!row || !canSeeCase(user, row)) return null;
  return await toCaseDetail(ctx, row);
}

/** Onde o cliente escreve: o contato numa linha ou, sem contato, só a conversa. */
export type CaseThread = {
  chatwootConversationId: number;
  chatwootInboxId?: number;
  chatwootContactId?: number;
};

const PREVIOUS_LIMIT = 10;
/** Atendimentos de um contato lidos por vez, somando todas as linhas. */
const CONTACT_SCAN = 100;

async function casesOf(ctx: QueryCtx, thread: CaseThread, status: "open" | "closed") {
  const { chatwootContactId: contactId } = thread;
  if (contactId === undefined) {
    return await ctx.db
      .query("whatsappCases")
      .withIndex("by_conversation_and_status", (q) =>
        q.eq("chatwootConversationId", thread.chatwootConversationId).eq("status", status)
      )
      .order("desc")
      .take(CONTACT_SCAN);
  }
  const rows = await ctx.db
    .query("whatsappCases")
    .withIndex("by_contact_and_status", (q) =>
      q.eq("chatwootContactId", contactId).eq("status", status)
    )
    .order("desc")
    .take(CONTACT_SCAN);
  // O mesmo contato pode ter um pedido em outra linha, que esta não deve mostrar.
  return rows.filter((row) => row.chatwootInboxId === thread.chatwootInboxId);
}

/** Todos os atendimentos do mesmo contato na linha. */
export async function threadCases(ctx: QueryCtx, thread: CaseThread) {
  return [...(await casesOf(ctx, thread, "open")), ...(await casesOf(ctx, thread, "closed"))];
}

export async function openCaseOf(ctx: QueryCtx, thread: CaseThread) {
  return (await casesOf(ctx, thread, "open"))[0] ?? null;
}

export async function conversationCases(ctx: QueryCtx, thread: CaseThread) {
  const current = await openCaseOf(ctx, thread);
  const previous: CaseDetail[] = [];
  for (const row of (await casesOf(ctx, thread, "closed")).slice(0, PREVIOUS_LIMIT)) {
    previous.push(await toCaseDetail(ctx, row));
  }
  return { current: current ? await toCaseDetail(ctx, current) : null, previous };
}

/** Quem pode ser responsável: usuários ativos com acesso aos atendimentos. */
export async function listAssignees(ctx: QueryCtx) {
  const users = await ctx.db
    .query("users")
    .withIndex("by_active", (q) => q.eq("isActive", true))
    .take(MAX_ACTIVE_USERS);
  return users
    .filter((user) => hasPermission(user, "atendimentos.write"))
    .map((user) => ({ _id: user._id, name: user.name, hasEmail: Boolean(user.email) }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

/** O registro por email é interno: só vai para quem trabalha com os atendimentos. */
export async function requireRecordRecipient(ctx: QueryCtx, userId: Id<"users">) {
  const user = await ctx.db.get("users", userId);
  if (!user?.isActive || !hasPermission(user, "atendimentos.write")) {
    throw ruleViolation("O registro só pode ir para alguém da equipe com acesso aos atendimentos.");
  }
  if (!user.email) throw ruleViolation(`${user.name} não tem email no cadastro`);
  return { email: user.email, name: user.name };
}
