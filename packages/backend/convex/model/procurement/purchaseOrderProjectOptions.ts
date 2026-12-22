import { v, type Infer } from "convex/values";
import type { QueryCtx } from "../../_generated/server";
import { isProjectArchived, resolveCustomerLabel } from "../engineering/projects";

/**
 * As obras para as quais se emite uma OC, para o seletor de obra da tela
 * Compras → Ordens de compra. Quem compra nem sempre lê obras (`obras.read`),
 * então isto não passa por `projects.list`: traz só o que o seletor mostra.
 */

/**
 * Teto de obras lidas, das de número mais alto (as mais novas) para as mais
 * antigas; as sem número vêm por último.
 */
const MAX_PROJECTS_SCANNED = 2000;

export const purchaseOrderProjectOptionValidator = v.object({
  _id: v.id("projects"),
  name: v.string(),
  legacyNumber: v.union(v.number(), v.null()),
  slug: v.union(v.string(), v.null()),
  customerName: v.union(v.string(), v.null()),
});
export type PurchaseOrderProjectOption = Infer<typeof purchaseOrderProjectOptionValidator>;

/** Obras abertas (não arquivadas), da de número mais alto para a mais antiga. */
export async function listPurchaseOrderProjectOptions(
  ctx: QueryCtx
): Promise<PurchaseOrderProjectOption[]> {
  const customerLabels = new Map<string, string | null>();
  const options: PurchaseOrderProjectOption[] = [];
  const projects = await ctx.db
    .query("projects")
    .withIndex("by_legacy_number")
    .order("desc")
    .take(MAX_PROJECTS_SCANNED);
  for (const project of projects) {
    if (isProjectArchived(project)) continue;
    options.push({
      _id: project._id,
      name: project.name,
      legacyNumber: project.legacyNumber ?? null,
      slug: project.slug ?? null,
      customerName: await resolveCustomerLabel(ctx, project, customerLabels),
    });
  }
  return options;
}
