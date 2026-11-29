/**
 * Pure update executors for AI proposals: patching markings (location override, discipline,
 * item reassignment, label, vertical, repeat), locations/regions and budget items.
 */
import { expandKitIds } from "./aiProposalDeletes";
import { groupKey } from "./budgetOrder";
import { NO_LOCATION } from "./quantities";
import {
  type AiItemPatch,
  type AiLocationPatch,
  type AiMarkingPatch,
  type Item,
  locationByName,
  locationOf,
  type Measurement,
  type Project,
  pruneLocations,
  type Zone,
} from "./types";

/**
 * Apply a patch to measurements (expanding kit groups for group-shared attributes: location,
 * discipline, label, vertical, repeat; `itemId` applies only to the explicitly requested ids of
 * matching non-derived kind).
 */
export function applyUpdateMarkings(
  project: Project,
  ids: readonly string[],
  patch: AiMarkingPatch,
): { project: Project; updated: string[]; notFound: string[] } {
  const unique = [...new Set(ids)];
  const explicitSet = new Set(unique);
  const existingIds = new Set(project.measurements.map((m) => m.id));
  const notFound = unique.filter((id) => !existingIds.has(id));
  const matchedExplicit = unique.filter((id) => existingIds.has(id));
  if (matchedExplicit.length === 0) return { project, updated: [], notFound };

  const hasGroupField =
    patch.locationId !== undefined ||
    patch.system !== undefined ||
    patch.label !== undefined ||
    patch.vertical !== undefined ||
    patch.repeat !== undefined;
  const groupSet = hasGroupField ? expandKitIds(project, matchedExplicit) : explicitSet;

  const itemsById = new Map(project.items.map((i) => [i.id, i]));
  const targetItem = patch.itemId ? itemsById.get(patch.itemId) : undefined;
  const validLocationOverride =
    patch.locationId === undefined
      ? undefined
      : patch.locationId === null
        ? null
        : patch.locationId === NO_LOCATION
          ? NO_LOCATION
          : locationOf(project, patch.locationId)
            ? patch.locationId
            : undefined;

  const updated: string[] = [];
  let changed = false;
  const measurements = project.measurements.map((m) => {
    const inGroup = groupSet.has(m.id);
    const inExplicit = explicitSet.has(m.id);
    if (!inGroup && !inExplicit) return m;
    const item = itemsById.get(m.itemId);

    let next: Measurement = m;
    let mChanged = false;

    if (
      inExplicit &&
      item &&
      targetItem &&
      !targetItem.derived &&
      !item.derived &&
      item.kind === targetItem.kind &&
      m.itemId !== targetItem.id
    ) {
      next = { ...next, itemId: targetItem.id };
      mChanged = true;
    }

    if (inGroup && validLocationOverride !== undefined) {
      if (validLocationOverride === null) {
        if (next.locationId !== undefined) {
          const { locationId: _cleared, ...rest } = next;
          next = rest;
          mChanged = true;
        }
      } else if (next.locationId !== validLocationOverride) {
        next = { ...next, locationId: validLocationOverride };
        mChanged = true;
      }
    }

    if (inGroup && patch.system !== undefined && item && !item.derived) {
      const cleanSys = patch.system === null ? undefined : patch.system.trim() || undefined;
      if (next.system !== cleanSys) {
        if (cleanSys === undefined) {
          const { system: _cleared, ...rest } = next;
          next = rest;
        } else {
          next = { ...next, system: cleanSys };
        }
        mChanged = true;
      }
    }

    if (inGroup && patch.label !== undefined) {
      const cleanLabel = patch.label === null ? undefined : patch.label.trim() || undefined;
      if (next.label !== cleanLabel) {
        if (cleanLabel === undefined) {
          const { label: _cleared, ...rest } = next;
          next = rest;
        } else {
          next = { ...next, label: cleanLabel };
        }
        mChanged = true;
      }
    }

    if (inGroup && patch.vertical !== undefined && item?.kind === "linear") {
      const cleanVert = patch.vertical && patch.vertical > 0 ? patch.vertical : undefined;
      if (next.vertical !== cleanVert) {
        if (cleanVert === undefined) {
          const { vertical: _cleared, ...rest } = next;
          next = rest;
        } else {
          next = { ...next, vertical: cleanVert };
        }
        mChanged = true;
      }
    }

    if (inGroup && patch.repeat !== undefined) {
      const cleanRep = patch.repeat && patch.repeat > 1 ? Math.round(patch.repeat) : undefined;
      if (next.repeat !== cleanRep) {
        if (cleanRep === undefined) {
          const { repeat: _cleared, ...rest } = next;
          next = rest;
        } else {
          next = { ...next, repeat: cleanRep };
        }
        mChanged = true;
      }
    }

    if (mChanged) {
      changed = true;
      updated.push(m.id);
      return next;
    }
    return m;
  });

  return {
    project: changed ? { ...project, measurements } : project,
    updated,
    notFound,
  };
}

/** Update a location's name (merging if another location already has that name) and/or regions. */
export function applyUpdateLocation(
  project: Project,
  target: { locationId?: string; regionId?: string; patch: AiLocationPatch },
): { project: Project; changed: boolean; locationId?: string } {
  const { patch } = target;
  let next = project;
  let changed = false;
  let resolvedLocationId = target.locationId;

  if (target.locationId && patch.name !== undefined) {
    const clean = patch.name.trim();
    const cur = locationOf(next, target.locationId);
    if (cur && clean && cur.name !== clean) {
      const existing = locationByName(next, clean);
      if (existing && existing.id !== cur.id) {
        resolvedLocationId = existing.id;
        next = pruneLocations({
          ...next,
          zones: next.zones.map((z) =>
            z.locationId === cur.id ? { ...z, locationId: existing.id } : z,
          ),
          measurements: next.measurements.map((m) =>
            m.locationId === cur.id ? { ...m, locationId: existing.id } : m,
          ),
        });
      } else {
        next = {
          ...next,
          locations: next.locations.map((l) => (l.id === cur.id ? { ...l, name: clean } : l)),
        };
      }
      changed = true;
    }
  }

  const wantsRegionUpdate =
    patch.repeat !== undefined || patch.hidden !== undefined || patch.points !== undefined;
  if (wantsRegionUpdate && (target.regionId || resolvedLocationId)) {
    const targetZoneIds = new Set(
      target.regionId
        ? [target.regionId]
        : next.zones.filter((z) => z.locationId === resolvedLocationId).map((z) => z.id),
    );
    if (targetZoneIds.size > 0) {
      let anyZoneChanged = false;
      const zones = next.zones.map((z) => {
        if (!targetZoneIds.has(z.id)) return z;
        let nextZone: Zone = z;
        let zChanged = false;

        if (patch.repeat !== undefined) {
          const cleanRep = patch.repeat && patch.repeat > 1 ? Math.round(patch.repeat) : undefined;
          if (nextZone.repeat !== cleanRep) {
            if (cleanRep === undefined) {
              const { repeat: _cleared, ...rest } = nextZone;
              nextZone = rest;
            } else {
              nextZone = { ...nextZone, repeat: cleanRep };
            }
            zChanged = true;
          }
        }
        if (patch.hidden !== undefined && Boolean(nextZone.hidden) !== patch.hidden) {
          if (!patch.hidden) {
            const { hidden: _cleared, ...rest } = nextZone;
            nextZone = rest;
          } else {
            nextZone = { ...nextZone, hidden: true };
          }
          zChanged = true;
        }
        if (
          target.regionId &&
          z.id === target.regionId &&
          patch.points &&
          patch.points.length >= 3
        ) {
          nextZone = { ...nextZone, points: patch.points };
          zChanged = true;
        }

        if (zChanged) {
          anyZoneChanged = true;
          return nextZone;
        }
        return z;
      });
      if (anyZoneChanged) {
        next = { ...next, zones };
        changed = true;
      }
    }
  }

  return { project: next, changed, locationId: resolvedLocationId };
}

/** Apply non-price edits to an existing budget item (regular, duct network, or VRF system). */
export function applyUpdateItem(
  project: Project,
  itemId: string,
  patch: AiItemPatch,
): { project: Project; changed: boolean } {
  const idx = project.items.findIndex((i) => i.id === itemId);
  if (idx < 0) return { project, changed: false };
  const cur = project.items[idx];
  let next: Item = cur;
  let changed = false;

  if (patch.name !== undefined) {
    const clean = patch.name.trim();
    if (clean && clean !== next.name) {
      next = { ...next, name: clean };
      changed = true;
    }
  }
  if (patch.group !== undefined) {
    const clean = patch.group.trim();
    if (clean && clean !== next.group) {
      const dropOrder = groupKey(clean) !== groupKey(next.group);
      next = { ...next, group: clean };
      if (dropOrder && next.order !== undefined) {
        const { order: _cleared, ...rest } = next;
        next = rest;
      }
      changed = true;
    }
  }
  if (patch.system !== undefined) {
    const clean = patch.system === null ? undefined : patch.system.trim() || undefined;
    if (next.system !== clean) {
      if (clean === undefined) {
        const { system: _cleared, ...rest } = next;
        next = rest;
      } else {
        next = { ...next, system: clean };
      }
      changed = true;
    }
  }
  if (patch.unit !== undefined && !cur.derived) {
    const clean = patch.unit === null ? undefined : patch.unit.trim() || undefined;
    if (next.unit !== clean) {
      if (clean === undefined) {
        const { unit: _cleared, ...rest } = next;
        next = rest;
      } else {
        next = { ...next, unit: clean };
      }
      changed = true;
    }
  }
  if (patch.factor !== undefined && !cur.derived) {
    const clean = patch.factor && patch.factor > 0 && patch.factor !== 1 ? patch.factor : undefined;
    if (next.factor !== clean) {
      if (clean === undefined) {
        const { factor: _cleared, ...rest } = next;
        next = rest;
      } else {
        next = { ...next, factor: clean };
      }
      changed = true;
    }
  }
  if (patch.vertical !== undefined && !cur.derived && cur.kind === "linear") {
    const clean = patch.vertical && patch.vertical > 0 ? patch.vertical : undefined;
    if (next.vertical !== clean) {
      if (clean === undefined) {
        const { vertical: _cleared, ...rest } = next;
        next = rest;
      } else {
        next = { ...next, vertical: clean };
      }
      changed = true;
    }
  }
  if (patch.manualQty !== undefined && cur.derived !== "duct") {
    const clean =
      cur.derived === "vrf"
        ? Math.max(1, Math.round(patch.manualQty ?? 1))
        : patch.manualQty && patch.manualQty > 0
          ? patch.manualQty
          : undefined;
    if (next.manualQty !== clean) {
      if (clean === undefined) {
        const { manualQty: _cleared, ...rest } = next;
        next = rest;
      } else {
        next = { ...next, manualQty: clean };
      }
      changed = true;
    }
  }
  if (
    patch.wastePct !== undefined &&
    !cur.derived &&
    patch.wastePct >= 0 &&
    next.wastePct !== patch.wastePct
  ) {
    next = { ...next, wastePct: patch.wastePct };
    changed = true;
  }

  if (!changed) return { project, changed: false };
  const items = [...project.items];
  items[idx] = next;
  return { project: { ...project, items }, changed: true };
}
