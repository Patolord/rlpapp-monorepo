/**
 * Review of the markings an AI agent created (`ai` on measurements and regions, see lib/agent)
 * and pending proposals (`aiProposals` for deletions/edits on existing entries). A suggestion or
 * proposal waits until the user accepts it, changes it (which also approves it) or discards it.
 * Pure: the store commits the results as undo steps.
 */
import { executeAiProposal, proposalTargets, pruneAiProposals } from "./aiProposals";
import { type AiProposal, type AiReview, type Project, pruneLocations } from "./types";

/** The review state a suggestion takes when the user changes its geometry. */
export const touchedAi = (ai: AiReview | undefined): AiReview | undefined =>
  ai === "suggested" ? "edited" : ai;

export interface AiStats {
  /** Suggestions and proposals still waiting for the user. */
  pending: number;
  /** Approved exactly as the agent proposed them. */
  accepted: number;
  /** Approved after the user changed their geometry. */
  edited: number;
  /** Discarded by the user before being accepted. */
  rejected: number;
}

export function aiStats(project: Project): AiStats {
  const stats: AiStats = {
    pending: project.aiProposals?.length ?? 0,
    accepted: project.aiAccepted ?? 0,
    edited: 0,
    rejected: project.aiRejected ?? 0,
  };
  for (const x of [...project.measurements, ...project.zones]) {
    if (x.ai === "suggested") stats.pending++;
    else if (x.ai === "accepted") stats.accepted++;
    else if (x.ai === "edited") stats.edited++;
  }
  return stats;
}

/** Share of the reviewed suggestions that were kept as drawn (0..1); null before any review. */
export function acceptanceRate(stats: AiStats): number | null {
  const reviewed = stats.accepted + stats.edited + stats.rejected;
  return reviewed === 0 ? null : stats.accepted / reviewed;
}

/** Ids of the suggestions and proposals still waiting, optionally only those on one page. */
export function pendingAiIds(
  project: Project,
  where?: { drawingId: string | null; page: number },
): string[] {
  const here = (x: { drawingId: string; page: number }) =>
    !where || (x.drawingId === where.drawingId && x.page === where.page);
  const proposalIds = (project.aiProposals ?? [])
    .filter((p) => {
      if (!where) return true;
      const { measurementIds, zoneIds } = proposalTargets(project, p);
      const measSet = new Set(measurementIds);
      const zoneSet = new Set(zoneIds);
      return (
        project.measurements.some((m) => measSet.has(m.id) && here(m)) ||
        project.zones.some((z) => zoneSet.has(z.id) && here(z))
      );
    })
    .map((p) => p.id);
  return [
    ...project.zones.filter((z) => z.ai === "suggested" && here(z)).map((x) => x.id),
    ...project.measurements.filter((m) => m.ai === "suggested" && here(m)).map((x) => x.id),
    ...proposalIds,
  ];
}

/**
 * The ids plus every other member of their kit groups: a kit run is reviewed as one, like it is
 * selected, moved and deleted as one.
 */
function withGroups(project: Project, ids: Iterable<string>): Set<string> {
  const want = new Set(ids);
  const links = new Set<string>();
  for (const m of project.measurements) if (m.linkId && want.has(m.id)) links.add(m.linkId);
  if (links.size > 0) {
    for (const m of project.measurements) if (m.linkId && links.has(m.linkId)) want.add(m.id);
  }
  return want;
}

/** Accept the pending suggestions and proposals among `ids` (all pending ones when omitted). */
export function acceptAi(project: Project, ids?: Iterable<string>): Project {
  const want = ids ? withGroups(project, ids) : null;
  const hit = (x: { id: string; ai?: AiReview }) =>
    x.ai === "suggested" && (!want || want.has(x.id));
  const proposals = project.aiProposals ?? [];
  const acceptedProposals: AiProposal[] = [];
  const remainingProposals: AiProposal[] = [];
  for (const p of proposals) {
    if (!want || want.has(p.id)) acceptedProposals.push(p);
    else remainingProposals.push(p);
  }
  const hasMarkings = project.measurements.some(hit) || project.zones.some(hit);
  if (!hasMarkings && acceptedProposals.length === 0) return project;

  let next: Project = {
    ...project,
    measurements: hasMarkings
      ? project.measurements.map((m) => (hit(m) ? { ...m, ai: "accepted" } : m))
      : project.measurements,
    zones: hasMarkings
      ? project.zones.map((z) => (hit(z) ? { ...z, ai: "accepted" } : z))
      : project.zones,
    ...(remainingProposals.length > 0
      ? { aiProposals: remainingProposals }
      : { aiProposals: undefined }),
  };
  if (remainingProposals.length === 0) {
    const { aiProposals: _empty, ...rest } = next;
    next = rest;
  }

  let appliedProposals = 0;
  for (const p of acceptedProposals) {
    const res = executeAiProposal(next, p);
    next = res.project;
    if (res.applied) appliedProposals++;
  }
  if (appliedProposals > 0) {
    next = { ...next, aiAccepted: (next.aiAccepted ?? 0) + appliedProposals };
  }
  return pruneAiProposals(next);
}

/**
 * Discard the pending suggestions and proposals among `ids` (all pending ones when omitted):
 * suggested markings are removed, pending proposals are dropped without applying them, and all
 * are counted as rejected. Markings already reviewed, or drawn by a person, are left alone.
 */
export function rejectAi(project: Project, ids?: Iterable<string>): Project {
  const want = ids ? withGroups(project, ids) : null;
  const hit = (x: { id: string; ai?: AiReview }) =>
    x.ai === "suggested" && (!want || want.has(x.id));
  const proposals = project.aiProposals ?? [];
  const keptProposals = proposals.filter((p) => (want ? !want.has(p.id) : false));
  const droppedProposals = proposals.length - keptProposals.length;
  const n =
    project.measurements.filter(hit).length + project.zones.filter(hit).length + droppedProposals;
  if (n === 0) return project;

  const base: Project = {
    ...project,
    measurements: project.measurements.filter((m) => !hit(m)),
    zones: project.zones.filter((z) => !hit(z)),
    aiRejected: (project.aiRejected ?? 0) + n,
  };
  if (keptProposals.length > 0) {
    base.aiProposals = keptProposals;
  } else {
    delete base.aiProposals;
  }
  return pruneAiProposals(pruneLocations(base));
}

/**
 * How many of the markings about to be deleted are pending suggestions: deleting one with the
 * Delete key is a rejection too, and is counted as one.
 */
export const pendingAmong = (project: Project, ids: Iterable<string>): number => {
  const want = new Set(ids);
  return [...project.measurements, ...project.zones].filter(
    (x) => want.has(x.id) && x.ai === "suggested",
  ).length;
};
