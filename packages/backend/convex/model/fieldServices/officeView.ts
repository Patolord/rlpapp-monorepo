import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { isProjectArchived } from "../engineering/projects";
import { loadActiveDisciplines, summarizeDiscipline } from "./disciplines";
import { loadRecentProjectStages, toStageRows } from "./stages";

// O que a engenharia acompanha no dashboard: as disciplinas da obra com o
// andamento de cada uma e o histórico de etapas, da mais nova para a mais antiga.

/** Teto de etapas lidas na visão de todas as obras. */
const COMPANY_STAGE_LIMIT = 100;

export async function listOfficeDisciplines(ctx: QueryCtx, projectId: Id<"projects">) {
  const rows = [];
  for (const discipline of await loadActiveDisciplines(ctx, projectId)) {
    rows.push(await summarizeDiscipline(ctx, discipline));
  }
  return rows;
}

/** Nome das disciplinas das etapas, com as arquivadas: a etapa continua no histórico. */
async function loadDisciplineNames(ctx: QueryCtx, stages: Doc<"serviceStages">[]) {
  const names = new Map<Id<"projectDisciplines">, string>();
  for (const { disciplineId } of stages) {
    if (names.has(disciplineId)) continue;
    const discipline = await ctx.db.get("projectDisciplines", disciplineId);
    if (discipline) names.set(discipline._id, discipline.name);
  }
  return names;
}

/** Etapas registradas desde `since` em todas as obras em aberto, da mais nova para a mais antiga. */
export async function listCompanyStages(ctx: QueryCtx, since: number) {
  const found = await ctx.db
    .query("serviceStages")
    .withIndex("by_creation_time", (q) => q.gte("_creationTime", since))
    .order("desc")
    .take(COMPANY_STAGE_LIMIT + 1);

  const projects = new Map<Id<"projects">, Doc<"projects">>();
  for (const projectId of new Set(found.map((stage) => stage.projectId))) {
    const project = await ctx.db.get("projects", projectId);
    if (project && !isProjectArchived(project)) projects.set(projectId, project);
  }
  const stages = found
    .slice(0, COMPANY_STAGE_LIMIT)
    .filter((stage) => projects.has(stage.projectId));

  const rows = await toStageRows(ctx, stages, await loadDisciplineNames(ctx, stages));
  return {
    stages: rows.map((row, index) => {
      const project = projects.get(stages[index]!.projectId)!;
      return {
        ...row,
        projectId: project._id,
        projectName: project.name,
        projectSlug: project.slug ?? project._id,
      };
    }),
    truncated: found.length > COMPANY_STAGE_LIMIT,
  };
}

export async function listOfficeStages(
  ctx: QueryCtx,
  input: { projectId: Id<"projects">; limit: number }
) {
  const stages = await loadRecentProjectStages(ctx, input.projectId, input.limit);
  const disciplineNames = await loadDisciplineNames(ctx, stages);
  const authors = new Map<Id<"users">, Doc<"users"> | null>();
  for (const stage of stages) {
    if (!authors.has(stage.createdByUserId)) {
      authors.set(stage.createdByUserId, await ctx.db.get("users", stage.createdByUserId));
    }
  }
  const rows = await toStageRows(ctx, stages, disciplineNames);
  return rows.map((row) => ({
    ...row,
    createdByName: authors.get(row.createdByUserId)?.name ?? "Usuário removido",
  }));
}
