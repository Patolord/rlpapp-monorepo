import { v, type Infer } from "convex/values";
import { projectStatus } from "../../schema/engineering";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { hasPermission, requirePermission } from "../../lib/rbac";
import { isProjectArchived } from "../engineering/projects";
import { createSite, loadSite, requireSiteOf } from "./sites";

// Da obra para a manutenção: a obra continua como está (custos, contratos,
// histórico) e passa a apontar para o local que ela entregou. O cliente do local
// pode ser outro: a construtora contrata a obra, o condomínio a manutenção.

const MAX_PROJECTS = 2000;

async function loadProject(ctx: QueryCtx, projectId: Id<"projects">): Promise<Doc<"projects">> {
  const project = await ctx.db.get("projects", projectId);
  if (!project) throw notFound("Obra não encontrada");
  return project;
}

export async function handOverProject(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    projectId: Id<"projects">;
    customerId: Id<"customers">;
    /** Local que já existe; sem ele, cria um com o nome e o endereço informados. */
    siteId?: Id<"maintenanceSites">;
    name?: string;
    address?: string;
  }
): Promise<Id<"maintenanceSites">> {
  requirePermission(user, "obras.write");
  const project = await loadProject(ctx, input.projectId);
  if (isProjectArchived(project)) throw ruleViolation("Esta obra está arquivada");
  if (project.maintenanceSiteId) throw ruleViolation("Esta obra já foi entregue para manutenção");
  const siteId = input.siteId
    ? (await requireSiteOf(ctx, input.siteId, input.customerId))._id
    : await createSite(ctx, user, {
        customerId: input.customerId,
        name: input.name?.trim() || project.name,
        address: input.address ?? project.address,
      });
  await ctx.db.patch("projects", project._id, { maintenanceSiteId: siteId });
  await logAudit(ctx, user, {
    action: "project.hand_over",
    tableName: "projects",
    recordId: project._id,
    entityLabel: project.name,
    details: (await loadSite(ctx, siteId)).name,
  });
  return siteId;
}

/** Desfaz a ligação. O local fica: pode já ter visitas. */
export async function undoHandOver(
  ctx: MutationCtx,
  user: Doc<"users">,
  projectId: Id<"projects">
): Promise<void> {
  requirePermission(user, "obras.write");
  const project = await loadProject(ctx, projectId);
  if (!project.maintenanceSiteId) return;
  await ctx.db.patch("projects", projectId, { maintenanceSiteId: undefined });
  await logAudit(ctx, user, {
    action: "project.undo_hand_over",
    tableName: "projects",
    recordId: projectId,
    entityLabel: project.name,
  });
}

export const handOverCandidateValidator = v.object({
  projectId: v.id("projects"),
  name: v.string(),
  slug: v.union(v.string(), v.null()),
  status: v.union(projectStatus, v.null()),
  customerId: v.union(v.id("customers"), v.null()),
  customerName: v.union(v.string(), v.null()),
  address: v.union(v.string(), v.null()),
  // O cliente da obra já recebe manutenção: talvez ela seja um local cadastrado
  // como obra.
  customerHasSite: v.boolean(),
});

/**
 * Obras a conferir: as concluídas que ainda não foram para a manutenção e as de
 * clientes que já recebem visitas. Só mostra; nada muda sem alguém entregar.
 */
export async function handOverCandidates(
  ctx: QueryCtx,
  user: Doc<"users">
): Promise<Infer<typeof handOverCandidateValidator>[]> {
  if (!hasPermission(user, "obras.read")) return [];
  const projects = await ctx.db
    .query("projects")
    .withIndex("by_maintenanceSite", (q) => q.eq("maintenanceSiteId", undefined))
    .take(MAX_PROJECTS);
  const found: Infer<typeof handOverCandidateValidator>[] = [];
  for (const project of projects) {
    if (isProjectArchived(project)) continue;
    const { customerId } = project;
    const site = customerId
      ? await ctx.db
          .query("maintenanceSites")
          .withIndex("by_customerId", (q) => q.eq("customerId", customerId))
          .first()
      : null;
    if (!site && project.status !== "completed") continue;
    const customer = customerId ? await ctx.db.get("customers", customerId) : null;
    found.push({
      projectId: project._id,
      name: project.name,
      slug: project.slug ?? null,
      status: project.status ?? null,
      customerId: customer?._id ?? null,
      customerName: customer?.name ?? project.client ?? null,
      address: project.address ?? null,
      customerHasSite: site !== null,
    });
  }
  return found.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}
