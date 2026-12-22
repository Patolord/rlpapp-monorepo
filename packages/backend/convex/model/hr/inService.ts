import { v, type Infer } from "convex/values";
import { components } from "../../_generated/api";
import type { QueryCtx } from "../../_generated/server";
import { geofencedWorksites } from "./ponto";

/** O mínimo do ponto que a engenharia vê: a pessoa e a obra da última marcação. */
export const inServiceValidator = v.array(
  v.object({
    userId: v.string(),
    name: v.string(),
    projectId: v.union(v.string(), v.null()),
    projectName: v.union(v.string(), v.null()),
  })
);

/** Em serviço: bateu a entrada e ainda não a saída (almoço e saída curta contam). */
const IN_SERVICE: readonly string[] = ["on_site", "lunch", "away"];

export async function listPeopleInService(
  ctx: QueryCtx,
  date: string
): Promise<Infer<typeof inServiceValidator>> {
  const live = await ctx.runQuery(components.ponto.presence.getLiveStatus, {
    date,
    worksites: await geofencedWorksites(ctx),
  });
  return live.people
    .filter((person) => IN_SERVICE.includes(person.status))
    .map(({ userId, name, projectId, projectName }) => ({ userId, name, projectId, projectName }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}
