/**
 * Pure delete & system-scope executors for AI proposals: erasing items, locations, markings
 * (with kit group expansion) and entire discipline/system tabs, plus renaming/merging systems.
 */
import { compareSystems } from "./budgetOrder";
import { markingSheet, sheetKey } from "./quantities";
import { foldName } from "./text";
import { type Item, type Measurement, type Project, pruneLocations, type Zone } from "./types";

/** Expand measurement ids to include every member of their kit (`linkId`) groups. */
export function expandKitIds(project: Project, ids: Iterable<string>): Set<string> {
  const want = new Set(ids);
  const links = new Set<string>();
  for (const m of project.measurements) if (m.linkId && want.has(m.id)) links.add(m.linkId);
  if (links.size > 0) {
    for (const m of project.measurements) if (m.linkId && links.has(m.linkId)) want.add(m.id);
  }
  return want;
}

/**
 * Erase budget items (regular, duct network, or VRF system) and all of their measurements.
 * Unknown ids are reported in `notFound`; returns the same project when nothing matched.
 */
export function applyDeleteItems(
  project: Project,
  ids: readonly string[],
): {
  project: Project;
  removed: { id: string; name: string; measurements: number }[];
  notFound: string[];
} {
  const unique = [...new Set(ids)];
  const byId = new Map(project.items.map((i) => [i.id, i]));
  const gone = new Set<string>();
  const notFound: string[] = [];
  for (const id of unique) {
    if (byId.has(id)) gone.add(id);
    else notFound.push(id);
  }
  if (gone.size === 0) return { project, removed: [], notFound };

  const measurementCounts = new Map<string, number>();
  for (const m of project.measurements) {
    if (gone.has(m.itemId)) {
      measurementCounts.set(m.itemId, (measurementCounts.get(m.itemId) ?? 0) + 1);
    }
  }
  const removed = project.items
    .filter((i) => gone.has(i.id))
    .map((i) => ({ id: i.id, name: i.name, measurements: measurementCounts.get(i.id) ?? 0 }));

  return {
    project: {
      ...project,
      items: project.items.filter((i) => !gone.has(i.id)),
      measurements: project.measurements.filter((m) => !gone.has(m.itemId)),
    },
    removed,
    notFound,
  };
}

/**
 * Erase locations and/or individual location regions. Each id may be a location id (removes the
 * location and all of its regions across every drawing/page) or a region/zone id (removes that
 * region and prunes the location if no regions remain).
 */
export function applyDeleteLocations(
  project: Project,
  ids: readonly string[],
): {
  project: Project;
  removedLocations: { id: string; name: string }[];
  removedRegions: string[];
  notFound: string[];
} {
  const unique = [...new Set(ids)];
  const locIds = new Set(project.locations.map((l) => l.id));
  const zoneIds = new Set(project.zones.map((z) => z.id));

  const targetLocations = new Set<string>();
  const targetZones = new Set<string>();
  const notFound: string[] = [];
  for (const id of unique) {
    if (locIds.has(id)) targetLocations.add(id);
    else if (zoneIds.has(id)) targetZones.add(id);
    else notFound.push(id);
  }
  if (targetLocations.size === 0 && targetZones.size === 0) {
    return { project, removedLocations: [], removedRegions: [], notFound };
  }

  const removedRegions = project.zones
    .filter((z) => targetLocations.has(z.locationId) || targetZones.has(z.id))
    .map((z) => z.id);
  const removedRegionSet = new Set(removedRegions);

  const next = pruneLocations({
    ...project,
    locations: project.locations,
    zones: project.zones.filter((z) => !removedRegionSet.has(z.id)),
  });
  const remainingLocIds = new Set(next.locations.map((l) => l.id));
  const removedLocations = project.locations
    .filter((l) => !remainingLocIds.has(l.id))
    .map((l) => ({ id: l.id, name: l.name }));

  return { project: next, removedLocations, removedRegions, notFound };
}

/**
 * Erase measurements and/or location regions by id regardless of review state. Kit runs (`linkId`)
 * are removed as a whole and empty locations are pruned.
 */
export function applyDeleteMarkings(
  project: Project,
  ids: readonly string[],
): { project: Project; removed: string[]; notFound: string[] } {
  const unique = [...new Set(ids)];
  const want = expandKitIds(project, unique);
  const hit = (x: Measurement | Zone) => want.has(x.id);
  const removed = [...project.measurements, ...project.zones].filter(hit).map((x) => x.id);
  const gone = new Set(removed);
  const notFound = unique.filter((id) => !gone.has(id));
  if (removed.length === 0) return { project, removed, notFound };
  return {
    project: pruneLocations({
      ...project,
      measurements: project.measurements.filter((m) => !gone.has(m.id)),
      zones: project.zones.filter((z) => !gone.has(z.id)),
    }),
    removed,
    notFound,
  };
}

export interface SystemScope {
  /** Canonical spelling of the system/discipline in the project. */
  name: string;
  items: Item[];
  measurements: Measurement[];
  /** Keys in `project.disciplines` matching this system. */
  disciplineKeys: string[];
  matchesProjectDefault: boolean;
  /** True when `project.system` is blank and items inherit the implicit `"Orçamento"` tab. */
  matchesImplicitFallback: boolean;
}

/** Resolve everything belonging to a discipline/system tab (case & accent insensitive). */
export function systemScopeOf(project: Project, system: string): SystemScope | null {
  const key = foldName(system.trim());
  if (!key) return null;

  const items = project.items.filter((i) => foldName(sheetKey(project, i)) === key);
  const itemIds = new Set(items.map((i) => i.id));
  const itemsById = new Map(project.items.map((i) => [i.id, i]));
  const measurements = project.measurements.filter((m) => {
    if (itemIds.has(m.itemId)) return true;
    const item = itemsById.get(m.itemId);
    return item ? foldName(markingSheet(project, m, item)) === key : false;
  });
  const disciplineKeys = Object.keys(project.disciplines).filter((k) => foldName(k.trim()) === key);
  const projectDefault = project.system.trim();
  const matchesProjectDefault = Boolean(projectDefault) && foldName(projectDefault) === key;
  const matchesImplicitFallback =
    !projectDefault && key === foldName("Orçamento") && items.some((i) => !i.system?.trim());

  if (
    items.length === 0 &&
    measurements.length === 0 &&
    disciplineKeys.length === 0 &&
    !matchesProjectDefault
  ) {
    return null;
  }

  const canonical =
    items
      .find((i) => {
        const s = i.system?.trim();
        return Boolean(s && foldName(s) === key);
      })
      ?.system?.trim() ??
    (matchesProjectDefault ? projectDefault : undefined) ??
    measurements
      .find((m) => {
        const s = m.system?.trim();
        return Boolean(s && foldName(s) === key);
      })
      ?.system?.trim() ??
    (matchesImplicitFallback ? "Orçamento" : undefined) ??
    disciplineKeys[0]?.trim() ??
    system.trim();

  return {
    name: canonical,
    items,
    measurements,
    disciplineKeys,
    matchesProjectDefault,
    matchesImplicitFallback,
  };
}

/** Summary of every active discipline/system tab in the project, in budget tab order. */
export function projectSystems(
  project: Project,
): { name: string; items: number; markings: number }[] {
  const names = new Map<string, string>();
  const addName = (raw: string | undefined) => {
    const clean = raw?.trim();
    if (!clean) return;
    const k = foldName(clean);
    if (!names.has(k)) names.set(k, clean);
  };
  if (project.system.trim()) addName(project.system);
  for (const item of project.items) addName(sheetKey(project, item));
  for (const m of project.measurements) addName(m.system);
  for (const k of Object.keys(project.disciplines)) addName(k);

  return [...names.values()]
    .sort(compareSystems)
    .map((name) => {
      const scope = systemScopeOf(project, name);
      return {
        name: scope?.name ?? name,
        items: scope?.items.length ?? 0,
        markings: scope?.measurements.length ?? 0,
      };
    })
    .filter(
      (s) => s.items > 0 || s.markings > 0 || Object.keys(project.disciplines).includes(s.name),
    );
}

/** Delete an entire discipline/system tab: all its items, markings and tab settings. */
export function applyDeleteSystem(
  project: Project,
  system: string,
  bound?: { itemIds?: readonly string[]; measurementIds?: readonly string[] },
): {
  project: Project;
  removedItems: number;
  removedMarkings: number;
  found: boolean;
  changed: boolean;
} {
  const scope = systemScopeOf(project, system);
  if (!scope) return { project, removedItems: 0, removedMarkings: 0, found: false, changed: false };

  const hasBound =
    bound !== undefined && (bound.itemIds !== undefined || bound.measurementIds !== undefined);
  const boundItemSet = bound?.itemIds ? new Set(bound.itemIds) : null;
  const boundMeasSet = bound?.measurementIds ? new Set(bound.measurementIds) : null;

  const dropItems = hasBound ? scope.items.filter((i) => boundItemSet?.has(i.id)) : scope.items;
  const dropItemIds = new Set(dropItems.map((i) => i.id));
  const dropMeasurements = hasBound
    ? scope.measurements.filter((m) => dropItemIds.has(m.itemId) || boundMeasSet?.has(m.id))
    : scope.measurements;
  const dropMeasIds = new Set(dropMeasurements.map((m) => m.id));

  const keepsRemainingEntries =
    dropItems.length < scope.items.length || dropMeasurements.length < scope.measurements.length;
  const dropDiscKeys = keepsRemainingEntries ? new Set<string>() : new Set(scope.disciplineKeys);
  const clearProjectDefault = scope.matchesProjectDefault && !keepsRemainingEntries;

  const changed =
    dropItemIds.size > 0 || dropMeasIds.size > 0 || dropDiscKeys.size > 0 || clearProjectDefault;
  if (!changed) {
    return { project, removedItems: 0, removedMarkings: 0, found: true, changed: false };
  }

  const disciplines = { ...project.disciplines };
  for (const k of dropDiscKeys) delete disciplines[k];

  return {
    project: {
      ...project,
      ...(clearProjectDefault ? { system: "" } : {}),
      disciplines,
      items: project.items.filter((i) => !dropItemIds.has(i.id)),
      measurements: project.measurements.filter((m) => !dropMeasIds.has(m.id)),
    },
    removedItems: dropItemIds.size,
    removedMarkings: dropMeasIds.size,
    found: true,
    changed: true,
  };
}

/** Rename or merge a discipline/system tab across items, markings, settings and project default. */
export function applyRenameSystem(
  project: Project,
  system: string,
  newName: string,
): { project: Project; found: boolean; changed: boolean } {
  const cleanNew = newName.trim();
  const scope = systemScopeOf(project, system);
  if (!scope || !cleanNew) return { project, found: Boolean(scope), changed: false };

  const oldKey = foldName(scope.name.trim());
  const nextProjectSystem = scope.matchesProjectDefault ? cleanNew : project.system;

  const items = project.items.map((i) => {
    const cleanSys = i.system?.trim();
    if (cleanSys && foldName(cleanSys) === oldKey) {
      return i.system === cleanNew ? i : { ...i, system: cleanNew };
    }
    if (!cleanSys && scope.matchesImplicitFallback) {
      return { ...i, system: cleanNew };
    }
    return i;
  });
  const itemsById = new Map(items.map((i) => [i.id, i]));
  const nextProjectForSheet = { ...project, system: nextProjectSystem, items };

  const measurements = project.measurements.map((m) => {
    const cleanSys = m.system?.trim();
    if (!cleanSys || foldName(cleanSys) !== oldKey) return m;
    const item = itemsById.get(m.itemId);
    if (item && foldName(sheetKey(nextProjectForSheet, item)) === foldName(cleanNew)) {
      const { system: _cleared, ...rest } = m;
      return rest;
    }
    return m.system === cleanNew ? m : { ...m, system: cleanNew };
  });

  const disciplines = { ...project.disciplines };
  let preserved = disciplines[cleanNew];
  for (const k of scope.disciplineKeys) {
    if (!preserved) preserved = disciplines[k];
    if (k !== cleanNew) delete disciplines[k];
  }
  if (preserved) disciplines[cleanNew] = preserved;

  const changed =
    nextProjectSystem !== project.system ||
    items.some((i, idx) => i !== project.items[idx]) ||
    measurements.some((m, idx) => m !== project.measurements[idx]) ||
    scope.disciplineKeys.some((k) => k !== cleanNew);

  if (!changed) return { project, found: true, changed: false };
  return {
    project: {
      ...project,
      system: nextProjectSystem,
      disciplines,
      items,
      measurements,
    },
    found: true,
    changed: true,
  };
}
