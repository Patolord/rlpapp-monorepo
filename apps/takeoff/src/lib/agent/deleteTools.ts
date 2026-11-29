/**
 * Reviewable deletion tools for the AI agent: proposing deletion of items, locations/regions,
 * markings and entire systems/disciplines — including human-drawn or already-accepted entries.
 * Nothing is erased until the user approves the proposal in the review panel at the end.
 */
import { expandKitIds, stageAiProposal, systemScopeOf } from "../aiProposals";
import { newId } from "../types";
import { optStr, str, stringList } from "./args";
import { type AgentTool, json } from "./toolTypes";
import { REASON_SCHEMA, resolveSystemName } from "./updateTools";

const deleteItemsTool: AgentTool = {
  name: "delete_items",
  title: "Propor exclusão de itens",
  description:
    "Propose deleting budget items (and all of their measurements, whether human-drawn, accepted or suggested) by item id from get_takeoff. Nothing is erased until the user approves the proposal in the review panel at the end.",
  inputSchema: {
    type: "object",
    properties: {
      item_ids: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
        description: "Item ids from get_takeoff to delete.",
      },
      reason: REASON_SCHEMA,
    },
    required: ["item_ids"],
  },
  readOnly: false,
  destructive: true,
  async run(args, ctx) {
    const ids = stringList(args, "item_ids");
    const reason = optStr(args, "reason");
    const project = ctx.project();
    const unique = [...new Set(ids)];
    const byId = new Map(project.items.map((i) => [i.id, i]));
    const matchedIds = unique.filter((id) => byId.has(id));
    const notFound = unique.filter((id) => !byId.has(id));

    if (matchedIds.length === 0) {
      return json({ status: "not_found", pending_items: [], not_found: notFound });
    }

    const measurementCounts = new Map<string, number>();
    for (const m of project.measurements) {
      measurementCounts.set(m.itemId, (measurementCounts.get(m.itemId) ?? 0) + 1);
    }
    const pendingItems = matchedIds.map((id) => ({
      id,
      name: byId.get(id)?.name ?? id,
      measurements: measurementCounts.get(id) ?? 0,
    }));

    let proposalId = "";
    ctx.commit((p) => {
      const staged = stageAiProposal(p, {
        id: newId(),
        kind: "delete_items",
        itemIds: matchedIds,
        ...(reason ? { reason } : {}),
      });
      proposalId = staged.proposal.id;
      return staged.project;
    });

    ctx.notify(
      pendingItems.length === 1
        ? `IA propôs excluir item "${pendingItems[0].name}" — aguarda aprovação`
        : `IA propôs excluir ${pendingItems.length} itens — aguarda aprovação`,
    );
    return json({
      status: "pending_approval",
      proposal_id: proposalId,
      pending_items: pendingItems,
      ...(notFound.length > 0 ? { not_found: notFound } : {}),
    });
  },
};

const deleteLocationsTool: AgentTool = {
  name: "delete_locations",
  title: "Propor exclusão de ambientes",
  description:
    "Propose deleting locations (ambientes/locais) and/or individual location regions regardless of review state (including human-drawn and accepted locations). Pass location_id values from get_takeoff (removes the location and all its regions) and/or region id values from list_markings (removes that specific region). Nothing is erased until the user approves in the review panel.",
  inputSchema: {
    type: "object",
    properties: {
      ids: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
        description: "Location ids (from get_takeoff) and/or region ids (from list_markings).",
      },
      reason: REASON_SCHEMA,
    },
    required: ["ids"],
  },
  readOnly: false,
  destructive: true,
  async run(args, ctx) {
    const ids = stringList(args, "ids");
    const reason = optStr(args, "reason");
    const project = ctx.project();
    const unique = [...new Set(ids)];
    const locMap = new Map(project.locations.map((l) => [l.id, l]));
    const zoneSet = new Set(project.zones.map((z) => z.id));

    const locationIds: string[] = [];
    const regionIds: string[] = [];
    const notFound: string[] = [];
    for (const id of unique) {
      if (locMap.has(id)) locationIds.push(id);
      else if (zoneSet.has(id)) regionIds.push(id);
      else notFound.push(id);
    }

    if (locationIds.length === 0 && regionIds.length === 0) {
      return json({
        status: "not_found",
        pending_locations: [],
        pending_regions: [],
        not_found: notFound,
      });
    }

    const locIdSet = new Set(locationIds);
    const regionIdSet = new Set(regionIds);
    const affectedRegions = project.zones
      .filter((z) => locIdSet.has(z.locationId) || regionIdSet.has(z.id))
      .map((z) => z.id);
    const affectedRegionSet = new Set(affectedRegions);
    const pendingLocations = project.locations
      .filter((l) => {
        if (locIdSet.has(l.id)) return true;
        const locZones = project.zones.filter((z) => z.locationId === l.id);
        return locZones.length > 0 && locZones.every((z) => affectedRegionSet.has(z.id));
      })
      .map((l) => ({ id: l.id, name: l.name }));

    let proposalId = "";
    ctx.commit((p) => {
      const staged = stageAiProposal(p, {
        id: newId(),
        kind: "delete_locations",
        locationIds,
        regionIds,
        ...(reason ? { reason } : {}),
      });
      proposalId = staged.proposal.id;
      return staged.project;
    });

    ctx.notify(
      pendingLocations.length === 1
        ? `IA propôs excluir ambiente "${pendingLocations[0].name}" — aguarda aprovação`
        : pendingLocations.length > 1
          ? `IA propôs excluir ${pendingLocations.length} ambientes — aguarda aprovação`
          : `IA propôs excluir ${affectedRegions.length} região(ões) de ambiente — aguarda aprovação`,
    );
    return json({
      status: "pending_approval",
      proposal_id: proposalId,
      pending_locations: pendingLocations,
      pending_regions: affectedRegions,
      ...(notFound.length > 0 ? { not_found: notFound } : {}),
    });
  },
};

const deleteMarkingsTool: AgentTool = {
  name: "delete_markings",
  title: "Propor exclusão de marcações",
  description:
    "Propose deleting specific measurements and/or location regions by id (from list_markings) regardless of review state — including human-drawn, accepted or edited markings. A kit run is removed as a whole. Nothing is erased until the user approves in the review panel (use remove_suggestions to immediately undo your own unreviewed mistakes).",
  inputSchema: {
    type: "object",
    properties: {
      ids: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
        description: "Measurement and/or location region ids from list_markings.",
      },
      reason: REASON_SCHEMA,
    },
    required: ["ids"],
  },
  readOnly: false,
  destructive: true,
  async run(args, ctx) {
    const ids = stringList(args, "ids");
    const reason = optStr(args, "reason");
    const project = ctx.project();
    const unique = [...new Set(ids)];
    const knownMeas = new Set(project.measurements.map((m) => m.id));
    const knownZones = new Set(project.zones.map((z) => z.id));

    const matchedInput = unique.filter((id) => knownMeas.has(id) || knownZones.has(id));
    const notFound = unique.filter((id) => !knownMeas.has(id) && !knownZones.has(id));

    if (matchedInput.length === 0) {
      return json({ status: "not_found", pending_markings: [], not_found: notFound });
    }

    const expanded = expandKitIds(project, matchedInput);
    const pendingMarkings = [
      ...project.measurements.filter((m) => expanded.has(m.id)).map((m) => m.id),
      ...project.zones.filter((z) => expanded.has(z.id)).map((z) => z.id),
    ];

    let proposalId = "";
    ctx.commit((p) => {
      const staged = stageAiProposal(p, {
        id: newId(),
        kind: "delete_markings",
        ids: pendingMarkings,
        ...(reason ? { reason } : {}),
      });
      proposalId = staged.proposal.id;
      return staged.project;
    });

    ctx.notify(`IA propôs excluir ${pendingMarkings.length} marcação(ões) — aguarda aprovação`);
    return json({
      status: "pending_approval",
      proposal_id: proposalId,
      pending_markings: pendingMarkings,
      ...(notFound.length > 0 ? { not_found: notFound } : {}),
    });
  },
};

const deleteSystemTool: AgentTool = {
  name: "delete_system",
  title: "Propor exclusão de sistema",
  description:
    "Propose deleting an entire system/discipline tab from the takeoff (all items and measurements belonging to that discipline). Nothing is erased until the user approves in the review panel.",
  inputSchema: {
    type: "object",
    properties: {
      system: {
        type: "string",
        description: "System/discipline name from get_takeoff.systems.",
      },
      reason: REASON_SCHEMA,
    },
    required: ["system"],
  },
  readOnly: false,
  destructive: true,
  async run(args, ctx) {
    const project = ctx.project();
    const system = resolveSystemName(project, str(args, "system"));
    const reason = optStr(args, "reason");
    const scope = systemScopeOf(project, system);

    const itemIds = (scope?.items ?? []).map((item) => item.id);
    const measurementIds = (scope?.measurements ?? []).map((m) => m.id);
    let proposalId = "";
    ctx.commit((p) => {
      const staged = stageAiProposal(p, {
        id: newId(),
        kind: "delete_system",
        system,
        itemIds,
        measurementIds,
        ...(reason ? { reason } : {}),
      });
      proposalId = staged.proposal.id;
      return staged.project;
    });

    ctx.notify(`IA propôs excluir o sistema "${system}" — aguarda aprovação`);
    return json({
      status: "pending_approval",
      proposal_id: proposalId,
      system,
      affected_items: (scope?.items ?? []).map((item) => ({
        id: item.id,
        name: item.name,
      })),
      affected_markings: scope?.measurements.length ?? 0,
    });
  },
};

export const DELETE_TOOLS: AgentTool[] = [
  deleteItemsTool,
  deleteLocationsTool,
  deleteMarkingsTool,
  deleteSystemTool,
];
