import { v, type Infer } from "convex/values";
import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { resolveRoles } from "../../lib/rbac";
import { isProjectArchived } from "./projects";

// As equipes de todas as obras de uma vez: quem a engenharia designou para cada
// obra ativa e quem da equipe de campo está sem nenhuma.

/** Teto de usuários ativos lidos (a RLP tem dezenas). */
const MAX_ACTIVE_USERS = 1000;

const teamMemberValidator = v.object({ _id: v.id("users"), name: v.string() });

export const projectTeamsValidator = v.object({
  projects: v.array(
    v.object({
      projectId: v.id("projects"),
      technicians: v.array(teamMemberValidator),
    })
  ),
  /** Técnicos de campo ativos que não estão em nenhuma obra em andamento. */
  unassigned: v.array(teamMemberValidator),
});

export async function listProjectTeams(
  ctx: QueryCtx
): Promise<Infer<typeof projectTeamsValidator>> {
  const users = await ctx.db
    .query("users")
    .withIndex("by_active", (q) => q.eq("isActive", true))
    .take(MAX_ACTIVE_USERS);
  users.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  // Mesma leitura da lista de obras (`listProjects`): a tabela é pequena e o
  // arquivamento não tem índice.
  const projects = (await ctx.db.query("projects").order("desc").collect()).filter(
    (project) => !isProjectArchived(project) && project.status !== "completed"
  );

  const assigned = new Set<Id<"users">>();
  const teams = projects.map((project) => {
    const technicianIds = new Set(project.technicianIds ?? []);
    const technicians = users
      .filter((user) => technicianIds.has(user._id))
      .map((user) => ({ _id: user._id, name: user.name }));
    for (const technician of technicians) assigned.add(technician._id);
    return { projectId: project._id, technicians };
  });

  return {
    projects: teams,
    unassigned: users
      .filter((user) => resolveRoles(user).includes("qr_operator") && !assigned.has(user._id))
      .map((user) => ({ _id: user._id, name: user.name })),
  };
}
