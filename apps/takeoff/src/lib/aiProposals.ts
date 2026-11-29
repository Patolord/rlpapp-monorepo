/**
 * Entry point and lifecycle helpers for pending AI proposals (`Project.aiProposals`):
 * executing, pruning dangling targets and staging/merging duplicate proposals.
 */
import {
  applyDeleteItems,
  applyDeleteLocations,
  applyDeleteMarkings,
  applyDeleteSystem,
  applyRenameSystem,
  systemScopeOf,
} from "./aiProposalDeletes";
import { applyUpdateItem, applyUpdateLocation, applyUpdateMarkings } from "./aiProposalUpdates";
import { NO_LOCATION } from "./quantities";
import { foldName } from "./text";
import type { AiProposal, Project } from "./types";

export {
  applyDeleteItems,
  applyDeleteLocations,
  applyDeleteMarkings,
  applyDeleteSystem,
  applyRenameSystem,
  expandKitIds,
  projectSystems,
  type SystemScope,
  systemScopeOf,
} from "./aiProposalDeletes";
export {
  type DescribedProposal,
  describeAiProposal,
  pendingProposalTargets,
  proposalTargets,
} from "./aiProposalDescribe";
export { applyUpdateItem, applyUpdateLocation, applyUpdateMarkings } from "./aiProposalUpdates";

/** Execute one pending AI proposal on `project`. */
export function applyAiProposal(project: Project, proposal: AiProposal): Project {
  switch (proposal.kind) {
    case "delete_markings":
      return applyDeleteMarkings(project, proposal.ids).project;
    case "delete_locations":
      return applyDeleteLocations(project, [...proposal.locationIds, ...proposal.regionIds])
        .project;
    case "delete_items":
      return applyDeleteItems(project, proposal.itemIds).project;
    case "delete_system":
      return applyDeleteSystem(project, proposal.system).project;
    case "update_markings":
      return applyUpdateMarkings(project, proposal.ids, proposal.patch).project;
    case "update_location":
      return applyUpdateLocation(project, proposal).project;
    case "update_item":
      return applyUpdateItem(project, proposal.itemId, proposal.patch).project;
    case "update_system":
      return applyRenameSystem(project, proposal.system, proposal.newName).project;
  }
}

/** Remove or trim pending proposals whose target entities no longer exist in `project`. */
export function pruneAiProposals(project: Project): Project {
  const list = project.aiProposals;
  if (!list || list.length === 0) return project;

  const measIds = new Set(project.measurements.map((m) => m.id));
  const zoneIds = new Set(project.zones.map((z) => z.id));
  const locIds = new Set(project.locations.map((l) => l.id));
  const itemIds = new Set(project.items.map((i) => i.id));

  let changed = false;
  const kept: AiProposal[] = [];

  for (const p of list) {
    switch (p.kind) {
      case "delete_markings": {
        const ids = p.ids.filter((id) => measIds.has(id) || zoneIds.has(id));
        if (ids.length === 0) {
          changed = true;
          continue;
        }
        if (ids.length !== p.ids.length) {
          changed = true;
          kept.push({ ...p, ids });
        } else {
          kept.push(p);
        }
        break;
      }
      case "delete_locations": {
        const locationIds = p.locationIds.filter((id) => locIds.has(id));
        const regionIds = p.regionIds.filter((id) => zoneIds.has(id));
        if (locationIds.length === 0 && regionIds.length === 0) {
          changed = true;
          continue;
        }
        if (
          locationIds.length !== p.locationIds.length ||
          regionIds.length !== p.regionIds.length
        ) {
          changed = true;
          kept.push({ ...p, locationIds, regionIds });
        } else {
          kept.push(p);
        }
        break;
      }
      case "delete_items": {
        const ids = p.itemIds.filter((id) => itemIds.has(id));
        if (ids.length === 0) {
          changed = true;
          continue;
        }
        if (ids.length !== p.itemIds.length) {
          changed = true;
          kept.push({ ...p, itemIds: ids });
        } else {
          kept.push(p);
        }
        break;
      }
      case "delete_system":
      case "update_system": {
        if (!systemScopeOf(project, p.system)) {
          changed = true;
          continue;
        }
        kept.push(p);
        break;
      }
      case "update_markings": {
        const ids = p.ids.filter((id) => measIds.has(id));
        const badLoc =
          typeof p.patch.locationId === "string" &&
          p.patch.locationId !== NO_LOCATION &&
          !locIds.has(p.patch.locationId);
        const badItem = p.patch.itemId !== undefined && !itemIds.has(p.patch.itemId);
        if (ids.length === 0 || badLoc || badItem) {
          changed = true;
          continue;
        }
        if (ids.length !== p.ids.length) {
          changed = true;
          kept.push({ ...p, ids });
        } else {
          kept.push(p);
        }
        break;
      }
      case "update_location": {
        const hasLoc = p.locationId ? locIds.has(p.locationId) : true;
        const hasReg = p.regionId ? zoneIds.has(p.regionId) : true;
        if ((!p.locationId && !p.regionId) || !hasLoc || !hasReg) {
          changed = true;
          continue;
        }
        kept.push(p);
        break;
      }
      case "update_item": {
        if (!itemIds.has(p.itemId)) {
          changed = true;
          continue;
        }
        kept.push(p);
        break;
      }
    }
  }

  if (!changed) return project;
  if (kept.length === 0) {
    const { aiProposals: _empty, ...rest } = project;
    return rest;
  }
  return { ...project, aiProposals: kept };
}

const sameIdSet = (a: readonly string[], b: readonly string[]): boolean => {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((x) => setA.has(x));
};

/**
 * Add a pending proposal to `project.aiProposals`, merging with an existing pending proposal of
 * the same kind & target so repeated tool calls do not create duplicate review cards.
 */
export function stageAiProposal(
  project: Project,
  proposal: AiProposal,
): { project: Project; proposal: AiProposal } {
  const existing = project.aiProposals ?? [];
  for (let i = 0; i < existing.length; i++) {
    const cur = existing[i];
    if (cur.kind !== proposal.kind) continue;
    let merged: AiProposal | null = null;
    if (cur.kind === "delete_markings" && proposal.kind === "delete_markings") {
      if (sameIdSet(cur.ids, proposal.ids)) {
        merged = { ...cur, reason: proposal.reason ?? cur.reason };
      }
    } else if (cur.kind === "delete_locations" && proposal.kind === "delete_locations") {
      if (
        sameIdSet(cur.locationIds, proposal.locationIds) &&
        sameIdSet(cur.regionIds, proposal.regionIds)
      ) {
        merged = { ...cur, reason: proposal.reason ?? cur.reason };
      }
    } else if (cur.kind === "delete_items" && proposal.kind === "delete_items") {
      if (sameIdSet(cur.itemIds, proposal.itemIds)) {
        merged = { ...cur, reason: proposal.reason ?? cur.reason };
      }
    } else if (cur.kind === "delete_system" && proposal.kind === "delete_system") {
      if (foldName(cur.system) === foldName(proposal.system)) {
        merged = { ...cur, reason: proposal.reason ?? cur.reason };
      }
    } else if (cur.kind === "update_markings" && proposal.kind === "update_markings") {
      if (sameIdSet(cur.ids, proposal.ids)) {
        merged = {
          ...cur,
          patch: { ...cur.patch, ...proposal.patch },
          reason: proposal.reason ?? cur.reason,
        };
      }
    } else if (cur.kind === "update_location" && proposal.kind === "update_location") {
      if (cur.locationId === proposal.locationId && cur.regionId === proposal.regionId) {
        merged = {
          ...cur,
          patch: { ...cur.patch, ...proposal.patch },
          reason: proposal.reason ?? cur.reason,
        };
      }
    } else if (cur.kind === "update_item" && proposal.kind === "update_item") {
      if (cur.itemId === proposal.itemId) {
        merged = {
          ...cur,
          patch: { ...cur.patch, ...proposal.patch },
          reason: proposal.reason ?? cur.reason,
        };
      }
    } else if (cur.kind === "update_system" && proposal.kind === "update_system") {
      if (foldName(cur.system) === foldName(proposal.system)) {
        merged = { ...cur, newName: proposal.newName, reason: proposal.reason ?? cur.reason };
      }
    }
    if (merged) {
      const next = [...existing];
      next[i] = merged;
      return { project: { ...project, aiProposals: next }, proposal: merged };
    }
  }
  return {
    project: { ...project, aiProposals: [...existing, proposal] },
    proposal,
  };
}
