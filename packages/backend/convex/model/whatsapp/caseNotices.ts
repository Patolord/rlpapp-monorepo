import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { hasPermission } from "../../lib/rbac";
import { notify, type NotificationInput } from "../notifications/notify";
import { canSeeCase, protocolOf } from "./caseQueries";

// Avisos do atendimento. O texto leva o assunto, então só recebe quem ainda
// enxerga o atendimento.

const OVERDUE_BATCH = 100;
const MAX_LINE_USERS = 50;

async function notifyCase(
  ctx: MutationCtx,
  row: Doc<"whatsappCases">,
  userId: Id<"users">,
  notice: { kind: "N24" | "N25" | "N26"; title: string },
  actorId?: Id<"users">
): Promise<number> {
  const user = await ctx.db.get("users", userId);
  if (!user?.isActive || !hasPermission(user, "atendimentos.read") || !canSeeCase(user, row)) return 0;
  const input: NotificationInput = {
    ...notice,
    body: `${protocolOf(row)} · ${row.subject}`,
    category: "atendimentos",
    target: "atendimento",
    params: { caseId: row._id },
  };
  return await notify(ctx, [userId], input, { actorId });
}

export async function notifyAssignee(
  ctx: MutationCtx,
  row: Doc<"whatsappCases">,
  actorId: Id<"users">
) {
  await notifyCase(ctx, row, row.assigneeId, { kind: "N24", title: "Atendimento para você" }, actorId);
}

/** Quem abriu e passou adiante fica sabendo que terminou. */
export async function notifyClosed(
  ctx: MutationCtx,
  row: Doc<"whatsappCases">,
  actorId: Id<"users">
) {
  await notifyCase(ctx, row, row.openedByUserId, { kind: "N26", title: "Atendimento encerrado" }, actorId);
}

/** Quem atende a linha do atendimento agora. */
async function lineUserIds(ctx: MutationCtx, row: Doc<"whatsappCases">): Promise<Id<"users">[]> {
  const inboxId = row.chatwootInboxId;
  if (inboxId === undefined) return [];
  const users = await ctx.db
    .query("users")
    .withIndex("by_whatsappInboxId", (q) => q.eq("whatsappInboxId", inboxId))
    .take(MAX_LINE_USERS);
  return users.map((user) => user._id);
}

/** Uma vez por prazo: ao responsável ou, se ele não o vê mais, a quem atende a linha. */
export async function notifyOverdueCases(ctx: MutationCtx): Promise<number> {
  const now = Date.now();
  const rows = await ctx.db
    .query("whatsappCases")
    .withIndex("by_status_and_overdueNotifiedAt_and_dueAt", (q) =>
      q.eq("status", "open").eq("overdueNotifiedAt", undefined).lte("dueAt", now)
    )
    .take(OVERDUE_BATCH);
  for (const row of rows) {
    const notice = { kind: "N25" as const, title: "Atendimento com prazo vencido" };
    const sent = await notifyCase(ctx, row, row.assigneeId, notice);
    if (sent === 0) {
      for (const userId of await lineUserIds(ctx, row)) await notifyCase(ctx, row, userId, notice);
    }
    await ctx.db.patch("whatsappCases", row._id, { overdueNotifiedAt: now });
  }
  return rows.length;
}
