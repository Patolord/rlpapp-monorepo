/**
 * Reviewable update tools for the AI agent: updating markings (including explicit location
 * attribution), locations/regions, budget items and system/discipline names. Edits to unreviewed
 * AI suggestions apply directly; edits to human-drawn or accepted entries stage an `AiProposal`
 * for the user to approve in the review panel.
 */
import {
  applyAiProposal,
  applyUpdateLocation,
  applyUpdateMarkings,
  expandKitIds,
  projectSystems,
  stageAiProposal,
  systemScopeOf,
} from "../aiProposals";
import { NO_LOCATION } from "../quantities";
import { foldName } from "../text";
import {
  type AiItemPatch,
  type AiLocationPatch,
  type AiMarkingPatch,
  type AiProposal,
  DISCIPLINE_SUGGESTIONS,
  locationOf,
  newId,
  type Project,
} from "../types";
import { optBool, optNum, optPoints, optStr, POINT_SCHEMA, str, stringList } from "./args";
import { disciplineFor } from "./edits";
import { type AgentTool, type JsonSchema, json, ToolError } from "./toolTypes";

export const LOCATION_ID_CREATE_SCHEMA: JsonSchema = {
  type: "string",
  description:
    'Optional explicit location id (from get_takeoff) this marking belongs to, overriding its geometric position on the drawing (e.g. piping serving an apartment while running through a corridor). Pass "" for "Sem local". Omit to use geometric containment.',
};

export const LOCATION_ID_UPDATE_SCHEMA: JsonSchema = {
  type: ["string", "null"],
  description:
    'Assign to a location id (from get_takeoff), "" for "Sem local", or null to revert to automatic geometric containment.',
};

export const REASON_SCHEMA: JsonSchema = {
  type: "string",
  description:
    "Short Portuguese explanation shown in the review panel so the user knows why this change is proposed.",
};

/** Resolve a location id (or a region/zone id from list_markings) to its canonical Location id. */
function resolveLocationId(project: Project, rawId: string): string | undefined {
  if (locationOf(project, rawId)) return rawId;
  const zone = project.zones.find((z) => z.id === rawId);
  if (zone && locationOf(project, zone.locationId)) return zone.locationId;
  return undefined;
}

/** Validate optional `location_id` when creating a measurement. */
export function parseLocationOverrideForCreate(
  args: Record<string, unknown>,
  project: Project,
): string | undefined {
  if (!("location_id" in args) || args.location_id === undefined || args.location_id === null) {
    return undefined;
  }
  if (typeof args.location_id !== "string") {
    throw new ToolError('"location_id" must be a location id string or "" for Sem local.');
  }
  const clean = args.location_id.trim();
  if (clean === "") return NO_LOCATION;
  const resolved = resolveLocationId(project, clean);
  if (!resolved) {
    const known = project.locations.map((l) => `${l.name} ("${l.id}")`).join(", ");
    throw new ToolError(
      `No location with id "${clean}". ${known ? `Available locations: ${known}.` : "No locations exist yet."}`,
    );
  }
  return resolved;
}

/** Validate optional `location_id` when updating a measurement (`null` clears override). */
export function parseLocationOverrideForUpdate(
  args: Record<string, unknown>,
  project: Project,
): { present: boolean; value: string | null | undefined } {
  if (!("location_id" in args) || args.location_id === undefined) {
    return { present: false, value: undefined };
  }
  if (args.location_id === null) {
    return { present: true, value: null };
  }
  if (typeof args.location_id !== "string") {
    throw new ToolError('"location_id" must be a location id string, "" for Sem local, or null.');
  }
  const clean = args.location_id.trim();
  if (clean === "") return { present: true, value: NO_LOCATION };
  const resolved = resolveLocationId(project, clean);
  if (!resolved) {
    const known = project.locations.map((l) => `${l.name} ("${l.id}")`).join(", ");
    throw new ToolError(
      `No location with id "${clean}". ${known ? `Available locations: ${known}.` : "No locations exist yet."}`,
    );
  }
  return { present: true, value: resolved };
}

export function resolveSystemName(project: Project, asked: string): string {
  const key = foldName(asked.trim());
  const systems = projectSystems(project);
  const found = systems.find((s) => foldName(s.name) === key);
  if (!found) {
    const names = systems.map((s) => s.name);
    throw new ToolError(
      `No system/discipline "${asked}" in this takeoff. ${names.length > 0 ? `Existing systems: ${names.join(", ")}.` : "No systems defined yet."}`,
    );
  }
  return found.name;
}

const updateMarkingsTool: AgentTool = {
  name: "update_markings",
  title: "Alterar marcações",
  description:
    'Update properties of existing measurements (by id from list_markings) — including manually-drawn, already-accepted, kit-grouped, duct or VRF markings. Use this to assign any measurement to a different location without touching any location polygon (location_id, e.g. attributing apartment piping, insulation, drains, kits or equipment in a corridor or technical area to the apartment they serve; "" for Sem local; null for automatic geometric position), change its discipline/system tab, reassign it to another compatible item, or adjust label, vertical length or repeat. Kit runs update as a whole for shared fields. Edits to unreviewed AI suggestions apply immediately; edits to human-drawn or already-accepted markings are queued for the user to approve in the review panel.',
  inputSchema: {
    type: "object",
    properties: {
      ids: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
        description: "Measurement ids from list_markings.",
      },
      location_id: LOCATION_ID_UPDATE_SCHEMA,
      discipline: {
        type: ["string", "null"],
        description:
          'Budget tab override (e.g. "AC Infraestrutura"), or "" / null to revert to each item\'s default discipline.',
      },
      item_id: {
        type: "string",
        description: "Reassign to another non-derived budget item of the same kind.",
      },
      label: {
        type: ["string", "null"],
        description: 'Short label shown on the drawing ("" or null clears).',
      },
      vertical: {
        type: "number",
        minimum: 0,
        description: "Extra vertical length in project units (0 clears).",
      },
      repeat: {
        type: "integer",
        minimum: 1,
        description: "Multiplier for identical runs/floors (1 clears).",
      },
      reason: REASON_SCHEMA,
    },
    required: ["ids"],
  },
  readOnly: false,
  async run(args, ctx) {
    const ids = stringList(args, "ids");
    const project = ctx.project();
    const locArg = parseLocationOverrideForUpdate(args, project);

    const hasDiscipline = "discipline" in args && args.discipline !== undefined;
    let disciplineVal: string | null | undefined;
    if (hasDiscipline) {
      if (args.discipline === null) {
        disciplineVal = null;
      } else if (typeof args.discipline === "string") {
        const clean = args.discipline.trim();
        disciplineVal = clean
          ? (disciplineFor(project, clean, undefined, undefined) ?? clean)
          : null;
      } else {
        throw new ToolError('"discipline" must be a string or null.');
      }
    }

    const itemId = optStr(args, "item_id");
    const hasLabel = "label" in args && args.label !== undefined;
    let labelVal: string | null | undefined;
    if (hasLabel) {
      if (args.label === null) labelVal = null;
      else if (typeof args.label === "string") labelVal = args.label.trim() || null;
      else throw new ToolError('"label" must be a string or null.');
    }

    const vertical = optNum(args, "vertical", { min: 0 });
    const repeat = optNum(args, "repeat", { min: 1, max: 10_000 });
    const reason = optStr(args, "reason");

    const patch: AiMarkingPatch = {
      ...(locArg.present ? { locationId: locArg.value } : {}),
      ...(hasDiscipline ? { system: disciplineVal } : {}),
      ...(itemId !== undefined ? { itemId } : {}),
      ...(hasLabel ? { label: labelVal } : {}),
      ...(vertical !== undefined ? { vertical } : {}),
      ...(repeat !== undefined ? { repeat: Math.round(repeat) } : {}),
    };

    if (Object.keys(patch).length === 0) {
      throw new ToolError(
        "Pass at least one field to update (location_id, discipline, item_id, label, vertical or repeat).",
      );
    }

    const itemsById = new Map(project.items.map((i) => [i.id, i]));
    if (itemId !== undefined) {
      const targetItem = itemsById.get(itemId);
      if (!targetItem) {
        throw new ToolError(`No item with id "${itemId}". Call get_takeoff or create_item.`);
      }
      if (targetItem.derived) {
        throw new ToolError(
          `Cannot reassign regular markings to derived item "${targetItem.name}".`,
        );
      }
    }

    const measById = new Map(project.measurements.map((m) => [m.id, m]));
    const unique = [...new Set(ids)];
    const notFound = unique.filter((id) => !measById.has(id));
    const matchedRaw = unique.filter((id) => measById.has(id));
    if (matchedRaw.length === 0) {
      return json({ status: "not_found", updated: [], not_found: notFound });
    }

    if (itemId !== undefined) {
      const targetItem = itemsById.get(itemId);
      for (const id of matchedRaw) {
        const m = measById.get(id);
        const curItem = m ? itemsById.get(m.itemId) : undefined;
        if (!curItem || !targetItem) continue;
        if (curItem.derived) {
          throw new ToolError(
            `Marking "${id}" belongs to derived item "${curItem.name}" and cannot be reassigned with update_markings.`,
          );
        }
        if (curItem.kind !== targetItem.kind) {
          throw new ToolError(
            `Marking "${id}" is "${curItem.kind}" and cannot be reassigned to "${targetItem.name}" ("${targetItem.kind}").`,
          );
        }
      }
    }

    const hasGroupField =
      patch.locationId !== undefined ||
      patch.system !== undefined ||
      patch.label !== undefined ||
      patch.vertical !== undefined ||
      patch.repeat !== undefined;

    // Partition requested ids into unreviewed AI suggestions vs existing/accepted markings.
    // When a kit-shared field is patched, check the whole kit link so a kit never splits
    // between direct apply and a staged proposal, while keeping `ids` scoped to `matchedRaw`
    // (so `itemId` only reassigns the explicitly requested members, and `applyUpdateMarkings`
    // expands kit-shared fields automatically).
    const suggestedIds: string[] = [];
    const existingIds: string[] = [];
    if (hasGroupField) {
      const byLink = new Map<string, string[]>();
      for (const id of matchedRaw) {
        const m = measById.get(id);
        if (!m) continue;
        if (m.linkId) {
          const list = byLink.get(m.linkId) ?? [];
          list.push(id);
          byLink.set(m.linkId, list);
        } else if (m.ai === "suggested") {
          suggestedIds.push(id);
        } else {
          existingIds.push(id);
        }
      }
      for (const [linkId, requestedMembers] of byLink) {
        const allMembers = project.measurements.filter((m) => m.linkId === linkId);
        const allSuggested = allMembers.every((m) => m.ai === "suggested");
        if (allSuggested) suggestedIds.push(...requestedMembers);
        else existingIds.push(...requestedMembers);
      }
    } else {
      for (const id of matchedRaw) {
        if (measById.get(id)?.ai === "suggested") suggestedIds.push(id);
        else existingIds.push(id);
      }
    }

    let appliedIds: string[] = [];
    let proposalId: string | undefined;
    let pendingTargetIds: string[] = [];
    ctx.commit((p) => {
      let next = p;
      if (suggestedIds.length > 0) {
        const res = applyUpdateMarkings(next, suggestedIds, patch);
        next = res.project;
        appliedIds = res.updated;
      }
      if (existingIds.length > 0) {
        const expanded = hasGroupField ? [...expandKitIds(p, existingIds)] : existingIds;
        // Store kit-expanded ids when only group-shared fields are patched so repeated calls on
        // sibling kit members deduplicate and partial deletions don't prune the remaining group.
        const proposalIds = itemId === undefined ? expanded : existingIds;
        const staged = stageAiProposal(next, {
          id: newId(),
          kind: "update_markings",
          ids: proposalIds,
          patch,
          ...(reason ? { reason } : {}),
        });
        next = staged.project;
        proposalId = staged.proposal.id;
        pendingTargetIds = expanded;
      }
      return next;
    });

    if (proposalId) {
      ctx.notify(
        `IA propôs alterar ${pendingTargetIds.length} marcação(ões) — aguarda aprovação na revisão`,
      );
    } else if (appliedIds.length > 0) {
      ctx.notify(`IA: ${appliedIds.length} marcação(ões) sugerida(s) atualizada(s)`);
    }

    const locName =
      locArg.present && locArg.value !== null && locArg.value !== undefined
        ? locArg.value === NO_LOCATION
          ? "Sem local"
          : (locationOf(project, locArg.value)?.name ?? locArg.value)
        : undefined;

    const status = proposalId
      ? "pending_approval"
      : appliedIds.length > 0
        ? "applied_to_suggestions"
        : "no_change";

    return json({
      status,
      ...(proposalId ? { proposal_id: proposalId, pending_markings: pendingTargetIds } : {}),
      ...(appliedIds.length > 0
        ? { [proposalId ? "applied_to_suggestions" : "updated"]: appliedIds }
        : !proposalId
          ? { updated: [] }
          : {}),
      ...(locArg.present
        ? {
            location:
              locArg.value === null ? "automático (pela posição)" : (locName ?? locArg.value),
          }
        : {}),
      ...(notFound.length > 0 ? { not_found: notFound } : {}),
    });
  },
};

const updateLocationTool: AgentTool = {
  name: "update_location",
  title: "Alterar ambiente",
  description:
    "Rename a location (ambiente/local) or edit a location region's multiplier (repeat), visibility (hidden) or polygon outline — including manually-drawn or already-accepted locations. Edits to unreviewed AI-suggested regions apply immediately; edits to human-drawn or accepted locations are queued for user approval in the review panel.",
  inputSchema: {
    type: "object",
    properties: {
      location_id: {
        type: "string",
        description: "Location id from get_takeoff (required if region_id is omitted).",
      },
      region_id: {
        type: "string",
        description: "Specific region/zone id from list_markings (required when passing polygon).",
      },
      name: { type: "string", description: "New location name in Portuguese." },
      repeat: {
        type: "integer",
        minimum: 1,
        description: "Multiplier for identical spaces (1 clears).",
      },
      hidden: { type: "boolean", description: "Hide or show the outline on the drawing." },
      polygon: {
        type: "array",
        items: POINT_SCHEMA,
        minItems: 3,
        description: "Replacement polygon outline for region_id, in page points.",
      },
      reason: REASON_SCHEMA,
    },
  },
  readOnly: false,
  async run(args, ctx) {
    const project = ctx.project();
    const regionId = optStr(args, "region_id");
    const zone = regionId ? project.zones.find((z) => z.id === regionId) : undefined;
    if (regionId && !zone) {
      throw new ToolError(`No location region with id "${regionId}". Call list_markings.`);
    }
    const locationId = optStr(args, "location_id") ?? zone?.locationId;
    if (!locationId) {
      throw new ToolError('Pass "location_id" and/or "region_id".');
    }
    const loc = locationOf(project, locationId);
    if (!loc) {
      throw new ToolError(`No location with id "${locationId}". Call get_takeoff.`);
    }
    if (zone && zone.locationId !== locationId) {
      throw new ToolError(`Region "${regionId}" belongs to another location, not "${loc.name}".`);
    }

    const name = optStr(args, "name");
    const repeat = optNum(args, "repeat", { min: 1, max: 10_000 });
    const hidden = optBool(args, "hidden");
    const polygon = optPoints(args, "polygon", 3);
    if (polygon && !regionId) {
      throw new ToolError('Pass "region_id" when updating a location\'s "polygon".');
    }
    const reason = optStr(args, "reason");

    const patch: AiLocationPatch = {
      ...(name !== undefined ? { name } : {}),
      ...(repeat !== undefined ? { repeat: Math.round(repeat) } : {}),
      ...(hidden !== undefined ? { hidden } : {}),
      ...(polygon !== undefined ? { points: polygon } : {}),
    };
    if (Object.keys(patch).length === 0) {
      throw new ToolError("Pass at least one field to update (name, repeat, hidden or polygon).");
    }

    const touchedRegions = zone ? [zone] : project.zones.filter((z) => z.locationId === locationId);
    const onlyUnreviewed =
      touchedRegions.length > 0 &&
      touchedRegions.every((z) => z.ai === "suggested") &&
      (name === undefined ||
        project.zones
          .filter((z) => z.locationId === locationId)
          .every((z) => z.ai === "suggested"));

    let proposalId: string | undefined;
    let resolvedLocationId = locationId;
    let resolvedLocationName = name?.trim() || loc.name;
    ctx.commit((p) => {
      if (onlyUnreviewed) {
        const res = applyUpdateLocation(p, { locationId, regionId, patch });
        resolvedLocationId = res.locationId ?? locationId;
        resolvedLocationName =
          locationOf(res.project, resolvedLocationId)?.name ?? resolvedLocationName;
        return res.project;
      }
      const staged = stageAiProposal(p, {
        id: newId(),
        kind: "update_location",
        locationId,
        ...(regionId ? { regionId } : {}),
        patch,
        ...(reason ? { reason } : {}),
      });
      proposalId = staged.proposal.id;
      return staged.project;
    });

    if (proposalId) {
      ctx.notify(`IA propôs alterar o ambiente "${loc.name}" — aguarda aprovação na revisão`);
      return json({
        status: "pending_approval",
        proposal_id: proposalId,
        location_id: locationId,
        location: loc.name,
        ...(regionId ? { region_id: regionId } : {}),
      });
    }
    ctx.notify(`IA: ambiente "${resolvedLocationName}" atualizado`);
    return json({
      status: "applied_to_suggestions",
      location_id: resolvedLocationId,
      location: resolvedLocationName,
      ...(regionId ? { region_id: regionId } : {}),
    });
  },
};

const updateItemTool: AgentTool = {
  name: "update_item",
  title: "Alterar item do orçamento",
  description:
    "Edit a budget item's name, group, discipline (budget tab), unit, factor, default vertical, manual quantity or waste percentage. Prices cannot be changed by the AI. A line you created (create_item, create_duct_network, create_vrf_system) changes at once (status applied); a line a person made is queued for the user to approve in the review panel (status pending_approval).",
  inputSchema: {
    type: "object",
    properties: {
      item_id: { type: "string", description: "Item id from get_takeoff." },
      name: { type: "string" },
      group: { type: "string", description: "Budget section/group." },
      discipline: {
        type: ["string", "null"],
        description: `Budget tab (${DISCIPLINE_SUGGESTIONS.map((d) => `"${d}"`).join(", ")}), or "" / null for takeoff default.`,
      },
      unit: { type: "string" },
      factor: { type: "number", minimum: 0.0001 },
      vertical: { type: "number", minimum: 0, description: "Default vertical length (0 clears)." },
      manual_qty: {
        type: ["number", "null"],
        minimum: 0,
        description: "Manual quantity override (pass null to clear).",
      },
      waste_pct: { type: "number", minimum: 0, maximum: 500 },
      reason: REASON_SCHEMA,
    },
    required: ["item_id"],
  },
  readOnly: false,
  async run(args, ctx) {
    const itemId = str(args, "item_id");
    const project = ctx.project();
    const item = project.items.find((i) => i.id === itemId);
    if (!item) {
      throw new ToolError(`No item with id "${itemId}". Call get_takeoff.`);
    }
    const name = optStr(args, "name");
    const group = optStr(args, "group");
    const unit = optStr(args, "unit");
    const factor = optNum(args, "factor", { min: 0.0001, max: 10_000 });
    const vertical = optNum(args, "vertical", { min: 0, max: 10_000 });
    const wastePct = optNum(args, "waste_pct", { min: 0, max: 500 });
    const hasDiscipline = "discipline" in args && args.discipline !== undefined;
    let disciplineVal: string | null | undefined;
    if (hasDiscipline) {
      if (args.discipline === null) disciplineVal = null;
      else if (typeof args.discipline === "string") {
        const clean = args.discipline.trim();
        disciplineVal = clean ? (disciplineFor(project, clean, undefined, item) ?? clean) : null;
      } else {
        throw new ToolError('"discipline" must be a string or null.');
      }
    }
    const hasManualQty = "manual_qty" in args && args.manual_qty !== undefined;
    const manualQtyVal =
      args.manual_qty === null ? null : optNum(args, "manual_qty", { min: 0, max: 1_000_000 });
    const reason = optStr(args, "reason");

    const patch: AiItemPatch = {
      ...(name !== undefined ? { name } : {}),
      ...(group !== undefined ? { group } : {}),
      ...(hasDiscipline ? { system: disciplineVal } : {}),
      ...(unit !== undefined ? { unit } : {}),
      ...(factor !== undefined ? { factor } : {}),
      ...(vertical !== undefined ? { vertical } : {}),
      ...(hasManualQty ? { manualQty: manualQtyVal } : {}),
      ...(wastePct !== undefined ? { wastePct } : {}),
    };
    if (Object.keys(patch).length === 0) {
      throw new ToolError("Pass at least one field to update on the item.");
    }

    const proposal: AiProposal = {
      id: newId(),
      kind: "update_item",
      itemId,
      patch,
      ...(reason ? { reason } : {}),
    };
    // the agent's own line is its own to correct: no one is asked to approve it
    if (item.byAgent) {
      ctx.commit((p) => applyAiProposal(p, proposal));
      const after = ctx.project().items.find((i) => i.id === itemId);
      ctx.notify(`IA: item "${after?.name ?? item.name}" alterado`);
      return json({ status: "applied", item_id: itemId, name: after?.name ?? item.name });
    }

    let proposalId = "";
    ctx.commit((p) => {
      const staged = stageAiProposal(p, proposal);
      proposalId = staged.proposal.id;
      return staged.project;
    });

    ctx.notify(`IA propôs alterar o item "${item.name}" — aguarda aprovação na revisão`);
    return json({
      status: "pending_approval",
      proposal_id: proposalId,
      item_id: itemId,
      name: item.name,
    });
  },
};

const updateSystemTool: AgentTool = {
  name: "update_system",
  title: "Renomear sistema/disciplina",
  description:
    "Rename or merge a discipline/system tab (updates every item, measurement override and discipline settings belonging to that system). When every line of the tab is one you created and nothing on it was drawn by a person, it changes at once (status applied); otherwise it is queued for user approval in the review panel (status pending_approval).",
  inputSchema: {
    type: "object",
    properties: {
      system: {
        type: "string",
        description: "Current system/discipline name (from get_takeoff.systems).",
      },
      new_name: { type: "string", description: "New system/discipline name." },
      reason: REASON_SCHEMA,
    },
    required: ["system", "new_name"],
  },
  readOnly: false,
  async run(args, ctx) {
    const project = ctx.project();
    const system = resolveSystemName(project, str(args, "system"));
    const newName = str(args, "new_name").trim();
    if (!newName) throw new ToolError('"new_name" cannot be empty.');
    if (foldName(system) === foldName(newName)) {
      throw new ToolError(`System is already named "${system}".`);
    }
    const reason = optStr(args, "reason");
    const scope = systemScopeOf(project, system);
    const proposal: AiProposal = {
      id: newId(),
      kind: "update_system",
      system,
      newName,
      ...(reason ? { reason } : {}),
    };
    // a tab that is all the agent's own work: lines it created, nothing a person drew
    const agentsOwn =
      scope !== null &&
      scope.items.length > 0 &&
      scope.items.every((i) => i.byAgent) &&
      scope.measurements.every((m) => m.ai !== undefined);
    if (agentsOwn) {
      ctx.commit((p) => applyAiProposal(p, proposal));
      ctx.notify(`IA: sistema "${system}" renomeado para "${newName}"`);
      return json({
        status: "applied",
        system,
        new_name: newName,
        affected_items: scope.items.length,
        affected_markings: scope.measurements.length,
      });
    }

    let proposalId = "";
    ctx.commit((p) => {
      const staged = stageAiProposal(p, proposal);
      proposalId = staged.proposal.id;
      return staged.project;
    });

    ctx.notify(
      `IA propôs renomear sistema "${system}" para "${newName}" — aguarda aprovação na revisão`,
    );
    return json({
      status: "pending_approval",
      proposal_id: proposalId,
      system,
      new_name: newName,
      affected_items: scope?.items.length ?? 0,
      affected_markings: scope?.measurements.length ?? 0,
    });
  },
};

export const UPDATE_TOOLS: AgentTool[] = [
  updateMarkingsTool,
  updateLocationTool,
  updateItemTool,
  updateSystemTool,
];
