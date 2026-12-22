import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { hasPermission } from "../../lib/rbac";
import { notify, type NotificationInput } from "../notifications/notify";
import { protocolOf } from "./caseQueries";

// Avisos do atendimento. O texto leva o assunto, então só recebe quem ainda
// tem acesso aos atendimentos.

const OVERDUE_BATCH = 100;

async function notifyCase(
  ctx: MutationCtx,
  row: Doc<"whatsappCases">,
  userId: Id<"users">,
  notice: { kind: "N24" | "N25" | "N26"; title: string },
  actorId?: Id<"users">
): Promise<number> {
  const user = await ctx.db.get("users", userId);
  if (!user?.isActive || !hasPermission(user, "atendimentos.read")) return 0;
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

/** Uma vez por prazo: ao responsável ou, se ele perdeu o acesso, a quem abriu. */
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
    if (sent === 0) await notifyCase(ctx, row, row.openedByUserId, notice);
    await ctx.db.patch("whatsappCases", row._id, { overdueNotifiedAt: now });
  }
  return rows.length;
}
