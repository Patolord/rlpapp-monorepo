import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { moveLineQuotes } from "./desktopBudget";

/**
 * O cliente aprovou o orçamento: ele passa a ser da obra, com as linhas e as
 * cotações, e daqui em diante não muda de obra nem é removido.
 */
export async function markTakeoffApproved(
  ctx: MutationCtx,
  takeoff: Doc<"takeoffs">,
  projectId: Id<"projects">
): Promise<void> {
  await placeTakeoff(ctx, takeoff, projectId, "approved");
}

/** A aprovação foi desfeita: o orçamento volta para onde estava antes dela. */
export async function unmarkTakeoffApproved(
  ctx: MutationCtx,
  takeoff: Doc<"takeoffs">,
  previous: { projectId: Id<"projects"> | undefined; status: Doc<"takeoffs">["status"] }
): Promise<void> {
  await placeTakeoff(ctx, takeoff, previous.projectId, previous.status);
}

async function placeTakeoff(
  ctx: MutationCtx,
  takeoff: Doc<"takeoffs">,
  projectId: Id<"projects"> | undefined,
  status: Doc<"takeoffs">["status"]
): Promise<void> {
  await ctx.db.patch("takeoffs", takeoff._id, { projectId, status, updatedAt: Date.now() });
  if (takeoff.projectId === projectId) return;
  const items = await ctx.db
    .query("takeoffItems")
    .withIndex("by_takeoff", (q) => q.eq("takeoffId", takeoff._id))
    .collect();
  for (const item of items) await ctx.db.patch("takeoffItems", item._id, { projectId });
  await moveLineQuotes(ctx, takeoff._id, items, projectId);
}
