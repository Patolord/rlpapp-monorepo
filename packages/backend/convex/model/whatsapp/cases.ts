import type { WhatsappCaseEventKind } from "@rlpapp/shared/whatsapp/cases";
import type { ServiceOrderType } from "@rlpapp/shared/manutencao/serviceOrders";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { alreadyExists, ruleViolation } from "../../lib/domainErrors";
import { hasPermission } from "../../lib/rbac";
import { isValidTimestamp } from "../kernel/timestamp";
import { createOrder } from "../serviceOrders/office";
import { notifyAssignee, notifyClosed } from "./caseNotices";
import { canSeeCase, type CaseThread, openCaseOf, protocolOf } from "./caseQueries";
import { findCustomerByPhone, findLinkByConversation } from "./match";

// Atendimento com protocolo: abrir, passar adiante, encerrar e reabrir. Quem
// chama já conferiu a permissão e se a pessoa enxerga o atendimento.

const SUBJECT_MAX = 120;
const TEXT_MAX = 2000;

function cleanText(value: string | undefined, max: number, label: string): string | undefined {
  const text = (value ?? "").trim();
  if (text.length > max) throw ruleViolation(`${label}: use até ${max} caracteres`);
  return text || undefined;
}

function requireText(value: string, max: number, label: string, missing: string): string {
  const text = cleanText(value, max, label);
  if (!text) throw ruleViolation(missing);
  return text;
}

function requireSubject(value: string): string {
  return requireText(value.replace(/\s+/g, " "), SUBJECT_MAX, "Assunto", "Informe o assunto do atendimento");
}

function requireFutureDueAt(dueAt: number): number {
  if (!isValidTimestamp(dueAt)) throw ruleViolation("Informe o prazo do atendimento");
  if (dueAt <= Date.now()) throw ruleViolation("O prazo precisa ser depois de agora");
  return dueAt;
}

async function requireAssignee(ctx: QueryCtx, userId: Id<"users">): Promise<void> {
  const user = await ctx.db.get("users", userId);
  if (!user?.isActive || !hasPermission(user, "atendimentos.write")) {
    throw ruleViolation("Esta pessoa não tem acesso aos atendimentos. Libere em Usuários.");
  }
}

function requireOpen(row: Doc<"whatsappCases">) {
  if (row.status !== "open") throw ruleViolation("Este atendimento já foi encerrado");
}

/** Ano do protocolo no fuso da empresa: a virada não acontece às 21h do dia 31. */
function protocolYear(now: number): number {
  return Number(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(now)
  );
}

export async function recordCaseEvent(
  ctx: MutationCtx,
  user: Doc<"users">,
  row: Doc<"whatsappCases">,
  event: { kind: WhatsappCaseEventKind; toUserId?: Id<"users">; note?: string }
): Promise<void> {
  await ctx.db.insert("whatsappCaseEvents", {
    ...event,
    caseId: row._id,
    userId: user._id,
    createdAt: Date.now(),
  });
  await logAudit(ctx, user, {
    action: `whatsapp_case.${event.kind}`,
    tableName: "whatsappCases",
    recordId: row._id,
    entityLabel: protocolOf(row),
  });
}

/** Grava a mudança e devolve o atendimento como ficou. */
async function patchCase(
  ctx: MutationCtx,
  row: Doc<"whatsappCases">,
  fields: Partial<Doc<"whatsappCases">>
): Promise<Doc<"whatsappCases">> {
  const updatedAt = Date.now();
  await ctx.db.patch("whatsappCases", row._id, { ...fields, updatedAt });
  return { ...row, ...fields, updatedAt };
}

export type OpenCaseInput = CaseThread & {
  contactName?: string;
  contactPhone?: string;
  subject: string;
  summary?: string;
  assigneeId: Id<"users">;
  dueAt: number;
};

export async function openCase(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: OpenCaseInput
): Promise<{ caseId: Id<"whatsappCases">; protocol: string }> {
  const { assigneeId, contactPhone } = input;
  const subject = requireSubject(input.subject);
  const summary = cleanText(input.summary, TEXT_MAX, "Resumo");
  const dueAt = requireFutureDueAt(input.dueAt);
  await requireAssignee(ctx, assigneeId);
  const current = await openCaseOf(ctx, input);
  if (current) {
    throw alreadyExists(`Este contato já tem o atendimento ${protocolOf(current)} em aberto`);
  }
  const link = await findLinkByConversation(ctx, input.chatwootConversationId);
  const customerId =
    link?.customerId ??
    (contactPhone ? (await findCustomerByPhone(ctx, contactPhone))?.customer._id : undefined);
  const now = Date.now();
  const year = protocolYear(now);
  // Dois abertos ao mesmo tempo não repetem número: o Convex refaz o que perdeu.
  const last = await ctx.db
    .query("whatsappCases")
    .withIndex("by_year_and_number", (q) => q.eq("year", year))
    .order("desc")
    .first();
  const caseId = await ctx.db.insert("whatsappCases", {
    year,
    number: (last?.number ?? 0) + 1,
    status: "open",
    subject,
    summary,
    chatwootConversationId: input.chatwootConversationId,
    chatwootInboxId: input.chatwootInboxId,
    chatwootContactId: input.chatwootContactId,
    contactName: input.contactName,
    contactPhone,
    customerId,
    projectId: link?.projectId,
    assigneeId,
    assignedByUserId: user._id,
    dueAt,
    openedByUserId: user._id,
    createdAt: now,
    updatedAt: now,
  });
  const row = (await ctx.db.get("whatsappCases", caseId))!;
  await recordCaseEvent(ctx, user, row, {
    kind: "opened",
    toUserId: assigneeId === user._id ? undefined : assigneeId,
  });
  await notifyAssignee(ctx, row, user._id);
  return { caseId, protocol: protocolOf(row) };
}

/** Passa para outra pessoa. O recado vai junto, porque ela pode não ver a conversa. */
export async function transferCase(
  ctx: MutationCtx,
  user: Doc<"users">,
  row: Doc<"whatsappCases">,
  input: { assigneeId: Id<"users">; note: string }
): Promise<void> {
  requireOpen(row);
  if (input.assigneeId === row.assigneeId) {
    throw ruleViolation("O atendimento já está com esta pessoa");
  }
  await requireAssignee(ctx, input.assigneeId);
  const note = requireText(
    input.note,
    TEXT_MAX,
    "Recado",
    "Escreva um recado para quem vai receber o atendimento"
  );
  const next = await patchCase(ctx, row, {
    assigneeId: input.assigneeId,
    assignedByUserId: user._id,
    overdueNotifiedAt: undefined,
  });
  await recordCaseEvent(ctx, user, next, {
    kind: "transferred",
    toUserId: input.assigneeId,
    note,
  });
  await notifyAssignee(ctx, next, user._id);
}

export async function updateCase(
  ctx: MutationCtx,
  user: Doc<"users">,
  row: Doc<"whatsappCases">,
  input: { subject: string; summary?: string; dueAt: number }
): Promise<void> {
  requireOpen(row);
  // Corrigir o assunto de um atendimento vencido não obriga a mudar o prazo.
  const moved = input.dueAt !== row.dueAt;
  const next = await patchCase(ctx, row, {
    subject: requireSubject(input.subject),
    summary: cleanText(input.summary, TEXT_MAX, "Resumo"),
    ...(moved ? { dueAt: requireFutureDueAt(input.dueAt), overdueNotifiedAt: undefined } : {}),
  });
  await recordCaseEvent(ctx, user, next, { kind: "updated" });
}

export async function closeCase(
  ctx: MutationCtx,
  user: Doc<"users">,
  row: Doc<"whatsappCases">,
  resolutionText: string
): Promise<void> {
  requireOpen(row);
  const resolution = requireText(
    resolutionText,
    TEXT_MAX,
    "Resumo",
    "Escreva o que foi resolvido antes de encerrar"
  );
  const next = await patchCase(ctx, row, {
    status: "closed",
    resolution,
    closedAt: Date.now(),
    closedByUserId: user._id,
  });
  await recordCaseEvent(ctx, user, next, { kind: "closed", note: resolution });
  await notifyClosed(ctx, next, user._id);
}

export async function reopenCase(
  ctx: MutationCtx,
  user: Doc<"users">,
  row: Doc<"whatsappCases">,
  dueAt: number
): Promise<void> {
  if (row.status === "open") throw ruleViolation("Este atendimento já está em aberto");
  const current = await openCaseOf(ctx, row);
  if (current) {
    throw ruleViolation(`Encerre antes o atendimento ${protocolOf(current)} deste contato`);
  }
  // Se o responsável saiu, trocou de linha ou perdeu o acesso, fica com quem reabriu.
  const assignee = await ctx.db.get("users", row.assigneeId);
  const available =
    assignee?.isActive &&
    hasPermission(assignee, "atendimentos.write") &&
    canSeeCase(assignee, row);
  const next = await patchCase(ctx, row, {
    status: "open",
    dueAt: requireFutureDueAt(dueAt),
    ...(available ? {} : { assigneeId: user._id, assignedByUserId: user._id }),
    overdueNotifiedAt: undefined,
    closedAt: undefined,
    closedByUserId: undefined,
    resolution: undefined,
  });
  await recordCaseEvent(ctx, user, next, { kind: "reopened" });
  await notifyAssignee(ctx, next, user._id);
}

export async function createCaseOrder(
  ctx: MutationCtx,
  user: Doc<"users">,
  row: Doc<"whatsappCases">,
  input: {
    type: ServiceOrderType;
    customerId: Id<"customers">;
    siteId?: Id<"maintenanceSites">;
    address?: string;
    description?: string;
    technicianId?: Id<"users">;
    scheduledFor: number;
    formId?: Id<"serviceOrderForms">;
  }
): Promise<Id<"serviceOrders">> {
  requireOpen(row);
  const existing = row.serviceOrderId
    ? await ctx.db.get("serviceOrders", row.serviceOrderId)
    : null;
  if (existing && existing.status !== "canceled") {
    throw alreadyExists("Este atendimento já tem uma ordem de serviço");
  }
  const orderId = await createOrder(ctx, user, input);
  const next = await patchCase(ctx, row, {
    serviceOrderId: orderId,
    customerId: row.customerId ?? input.customerId,
  });
  await recordCaseEvent(ctx, user, next, { kind: "order_created" });
  return orderId;
}
