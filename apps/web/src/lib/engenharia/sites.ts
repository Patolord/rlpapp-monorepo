import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

import { matchesSearch } from "@/lib/engenharia/service-orders";

export type SiteRow = FunctionReturnType<typeof api.maintenanceSites.list>[number];
export type SiteDetail = NonNullable<FunctionReturnType<typeof api.maintenanceSites.get>>;
export type SiteOption = FunctionReturnType<typeof api.maintenanceSites.listOptions>[number];
export type ProjectToReview = FunctionReturnType<
  typeof api.maintenanceSites.projectsToReview
>[number];

/** Abas da tela de locais, como aparecem em `?ver=`. */
export const SITE_VIEWS = ["em-uso", "obras", "arquivados"] as const;
export type SiteView = (typeof SITE_VIEWS)[number];

export function parseSiteView(value: unknown): SiteView | undefined {
  return SITE_VIEWS.find((view) => view === value);
}

export function searchSites(sites: SiteRow[], term: string): SiteRow[] {
  return sites.filter((site) => matchesSearch([site.customerName, site.name, site.address], term));
}

export function searchProjects(projects: ProjectToReview[], term: string): ProjectToReview[] {
  return projects.filter((project) =>
    matchesSearch([project.name, project.customerName, project.address], term)
  );
}

/**
 * O local que vale num formulário: o que a pessoa escolheu ou, se ela ainda não
 * escolheu, o único que o cliente tem. A escolha de outro cliente não vale.
 */
export function pickedSite<Site extends { _id: string }>(
  sites: Site[] | undefined,
  chosenId: string | null,
  preselectOnly: boolean
): Site | null {
  const chosen = sites?.find((site) => site._id === chosenId);
  if (chosen) return chosen;
  return preselectOnly && sites?.length === 1 ? sites[0] : null;
}
