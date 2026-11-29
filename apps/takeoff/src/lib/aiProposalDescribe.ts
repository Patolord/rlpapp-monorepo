/**
 * Target resolution and human-readable Portuguese descriptions for pending AI proposals
 * (`Project.aiProposals`), used by the canvas overlay, review panel and `get_takeoff`.
 */
import { expandKitIds, systemScopeOf } from "./aiProposalDeletes";
import { locationIdOf, NO_LOCATION } from "./quantities";
import { type AiProposal, type Item, locationOf, type Project, type Zone } from "./types";

/** Resolve all measurement and zone ids directly affected by a proposal. */
export function proposalTargets(
  project: Project,
  proposal: AiProposal,
): { measurementIds: string[]; zoneIds: string[] } {
  switch (proposal.kind) {
    case "delete_markings": {
      const want = expandKitIds(project, proposal.ids);
      return {
        measurementIds: project.measurements.filter((m) => want.has(m.id)).map((m) => m.id),
        zoneIds: project.zones.filter((z) => want.has(z.id)).map((z) => z.id),
      };
    }
    case "delete_locations": {
      const locs = new Set(proposal.locationIds);
      const regs = new Set(proposal.regionIds);
      return {
        measurementIds: [],
        zoneIds: project.zones
          .filter((z) => locs.has(z.locationId) || regs.has(z.id))
          .map((z) => z.id),
      };
    }
    case "delete_items": {
      const items = new Set(proposal.itemIds);
      return {
        measurementIds: project.measurements.filter((m) => items.has(m.itemId)).map((m) => m.id),
        zoneIds: [],
      };
    }
    case "delete_system": {
      const scope = systemScopeOf(project, proposal.system);
      if (!scope) return { measurementIds: [], zoneIds: [] };
      const hasBound = proposal.itemIds !== undefined || proposal.measurementIds !== undefined;
      if (!hasBound) return { measurementIds: scope.measurements.map((m) => m.id), zoneIds: [] };
      const boundItems = new Set(proposal.itemIds ?? []);
      const boundMeas = new Set(proposal.measurementIds ?? []);
      return {
        measurementIds: scope.measurements
          .filter((m) => boundItems.has(m.itemId) || boundMeas.has(m.id))
          .map((m) => m.id),
        zoneIds: [],
      };
    }
    case "update_system": {
      const scope = systemScopeOf(project, proposal.system);
      return {
        measurementIds: scope?.measurements.map((m) => m.id) ?? [],
        zoneIds: [],
      };
    }
    case "update_markings": {
      const hasGroupField =
        proposal.patch.locationId !== undefined ||
        proposal.patch.system !== undefined ||
        proposal.patch.label !== undefined ||
        proposal.patch.vertical !== undefined ||
        proposal.patch.repeat !== undefined;
      const want = hasGroupField ? expandKitIds(project, proposal.ids) : new Set(proposal.ids);
      return {
        measurementIds: project.measurements.filter((m) => want.has(m.id)).map((m) => m.id),
        zoneIds: [],
      };
    }
    case "update_location": {
      const affectsWholeLocation = proposal.patch.name !== undefined || !proposal.regionId;
      const zoneIds =
        affectsWholeLocation && proposal.locationId
          ? project.zones.filter((z) => z.locationId === proposal.locationId).map((z) => z.id)
          : proposal.regionId
            ? project.zones.filter((z) => z.id === proposal.regionId).map((z) => z.id)
            : [];
      return { measurementIds: [], zoneIds };
    }
    case "update_item": {
      return {
        measurementIds: project.measurements
          .filter((m) => m.itemId === proposal.itemId)
          .map((m) => m.id),
        zoneIds: [],
      };
    }
  }
}

const EMPTY_TARGETS: { deleteIds: Set<string>; updateIds: Set<string> } = {
  deleteIds: new Set(),
  updateIds: new Set(),
};

const pendingTargetsCache = new WeakMap<
  Project,
  { deleteIds: Set<string>; updateIds: Set<string> }
>();

/**
 * Sets of measurement/zone ids currently targeted by pending delete or update proposals.
 * Memoized per `Project` reference so canvas redraws on pan/zoom/hover stay O(1).
 */
export function pendingProposalTargets(project: Project): {
  deleteIds: Set<string>;
  updateIds: Set<string>;
} {
  if (!project.aiProposals || project.aiProposals.length === 0) return EMPTY_TARGETS;
  const cached = pendingTargetsCache.get(project);
  if (cached) return cached;
  const deleteIds = new Set<string>();
  const updateIds = new Set<string>();
  for (const p of project.aiProposals) {
    const { measurementIds, zoneIds } = proposalTargets(project, p);
    const target = p.kind.startsWith("delete_") ? deleteIds : updateIds;
    for (const id of measurementIds) target.add(id);
    for (const id of zoneIds) target.add(id);
  }
  const result = { deleteIds, updateIds };
  pendingTargetsCache.set(project, result);
  return result;
}

export interface DescribedProposal {
  action: "delete" | "update";
  title: string;
  summary: string;
  details: string[];
}

/** Human-readable Portuguese description of a pending AI proposal for the review panel. */
export function describeAiProposal(project: Project, proposal: AiProposal): DescribedProposal {
  const itemsById = new Map(project.items.map((i) => [i.id, i]));
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  switch (proposal.kind) {
    case "delete_markings": {
      const { measurementIds, zoneIds } = proposalTargets(project, proposal);
      const measSet = new Set(measurementIds);
      const byItem = new Map<string, number>();
      for (const m of project.measurements) {
        if (!measSet.has(m.id)) continue;
        const name = itemsById.get(m.itemId)?.name ?? "Item";
        byItem.set(name, (byItem.get(name) ?? 0) + 1);
      }
      const details: string[] = [
        ...[...byItem.entries()].map(
          ([name, count]) => `${name} (${plural(count, "marcação", "marcações")})`,
        ),
        ...zoneIds.map((zid) => {
          const z = project.zones.find((x) => x.id === zid);
          const loc = z ? locationOf(project, z.locationId)?.name : undefined;
          return `Contorno de ${loc ?? "local"} (pág. ${(z?.page ?? 0) + 1})`;
        }),
      ];
      const total = measurementIds.length + zoneIds.length;
      const singleItem = byItem.size === 1 && zoneIds.length === 0 ? [...byItem.keys()][0] : null;
      return {
        action: "delete",
        title: singleItem
          ? `Excluir marcações: ${singleItem}`
          : `Excluir ${plural(total, "marcação", "marcações")}`,
        summary: [
          ...(measurementIds.length > 0
            ? [plural(measurementIds.length, "medição", "medições")]
            : []),
          ...(zoneIds.length > 0 ? [plural(zoneIds.length, "contorno", "contornos")] : []),
        ].join(" · "),
        details,
      };
    }

    case "delete_locations": {
      const { zoneIds } = proposalTargets(project, proposal);
      const zoneIdSet = new Set(zoneIds);
      const explicitLocSet = new Set(proposal.locationIds);
      const wholeLocs = project.locations.filter((l) => {
        if (explicitLocSet.has(l.id)) return true;
        const locZones = project.zones.filter((z) => z.locationId === l.id);
        return locZones.length > 0 && locZones.every((z) => zoneIdSet.has(z.id));
      });
      const wholeLocIdSet = new Set(wholeLocs.map((l) => l.id));
      const partialRegions = proposal.regionIds
        .map((rid) => project.zones.find((z) => z.id === rid))
        .filter((z): z is Zone => z !== undefined && !wholeLocIdSet.has(z.locationId));

      const details: string[] = [
        ...wholeLocs.map((l) => {
          const count = project.zones.filter((z) => z.locationId === l.id).length;
          return `${l.name} (${plural(count, "contorno", "contornos")})`;
        }),
        ...partialRegions.map(
          (z) =>
            `Contorno de ${locationOf(project, z.locationId)?.name ?? "local"} (pág. ${z.page + 1})`,
        ),
      ];
      const title =
        wholeLocs.length === 1 && partialRegions.length === 0
          ? `Excluir local: ${wholeLocs[0].name}`
          : wholeLocs.length > 0
            ? `Excluir ${plural(wholeLocs.length, "local", "locais")}`
            : `Excluir ${plural(zoneIds.length, "contorno de local", "contornos de local")}`;
      return {
        action: "delete",
        title,
        summary: `${plural(zoneIds.length, "contorno", "contornos")} · medições mantidas`,
        details,
      };
    }

    case "delete_items": {
      const items = proposal.itemIds
        .map((id) => itemsById.get(id))
        .filter((i): i is Item => Boolean(i));
      const measCount = project.measurements.filter((m) =>
        proposal.itemIds.includes(m.itemId),
      ).length;
      const details = items.map((i) => {
        const c = project.measurements.filter((m) => m.itemId === i.id).length;
        const kindLabel =
          i.derived === "duct" ? "Rede de dutos" : i.derived === "vrf" ? "Sistema VRF" : i.group;
        return `${i.name} · ${kindLabel} (${plural(c, "marcação", "marcações")})`;
      });
      return {
        action: "delete",
        title:
          items.length === 1
            ? `Excluir item: ${items[0].name}`
            : `Excluir ${plural(items.length, "item", "itens")} do orçamento`,
        summary: `${plural(items.length, "item", "itens")} · ${plural(measCount, "marcação", "marcações")}`,
        details,
      };
    }

    case "delete_system": {
      const scope = systemScopeOf(project, proposal.system);
      const name = scope?.name ?? proposal.system;
      const hasBound = proposal.itemIds !== undefined || proposal.measurementIds !== undefined;
      const boundItems = new Set(proposal.itemIds ?? []);
      const boundMeas = new Set(proposal.measurementIds ?? []);
      const items = scope
        ? hasBound
          ? scope.items.filter((i) => boundItems.has(i.id))
          : scope.items
        : [];
      const dropItemIds = new Set(items.map((i) => i.id));
      const measCount = scope
        ? hasBound
          ? scope.measurements.filter((m) => dropItemIds.has(m.itemId) || boundMeas.has(m.id))
              .length
          : scope.measurements.length
        : 0;
      return {
        action: "delete",
        title: `Excluir sistema: ${name}`,
        summary: `${plural(items.length, "item", "itens")} · ${plural(measCount, "marcação", "marcações")}`,
        details: items.map((i) => i.name),
      };
    }

    case "update_markings": {
      const { measurementIds } = proposalTargets(project, proposal);
      const measSet = new Set(measurementIds);
      const affected = project.measurements.filter((m) => measSet.has(m.id));
      const changes: string[] = [];
      if (proposal.patch.locationId !== undefined) {
        const dest =
          proposal.patch.locationId === null
            ? "Automático (pela posição)"
            : proposal.patch.locationId === NO_LOCATION
              ? "Sem local"
              : (locationOf(project, proposal.patch.locationId)?.name ?? proposal.patch.locationId);
        const origins = [
          ...new Set(
            affected.map((m) => {
              const it = itemsById.get(m.itemId);
              const lid = it ? locationIdOf(project, m, it.kind) : NO_LOCATION;
              return lid ? (locationOf(project, lid)?.name ?? lid) : "Sem local";
            }),
          ),
        ].filter((name) => name !== dest);
        const from = origins.length > 0 && origins.length <= 3 ? origins.join(", ") : null;
        changes.push(from ? `Local: ${from} → ${dest}` : `Local: ${dest}`);
      }
      if (proposal.patch.system !== undefined) {
        changes.push(
          proposal.patch.system === null || !proposal.patch.system.trim()
            ? "Disciplina: padrão do item"
            : `Disciplina: ${proposal.patch.system.trim()}`,
        );
      }
      if (proposal.patch.itemId !== undefined) {
        const target = itemsById.get(proposal.patch.itemId)?.name ?? proposal.patch.itemId;
        changes.push(`Item: ${target}`);
      }
      if (proposal.patch.label !== undefined) {
        changes.push(proposal.patch.label ? `Rótulo: ${proposal.patch.label}` : "Remover rótulo");
      }
      if (proposal.patch.vertical !== undefined) {
        changes.push(
          proposal.patch.vertical && proposal.patch.vertical > 0
            ? `Vertical: ${proposal.patch.vertical} ${project.unit}`
            : "Remover vertical",
        );
      }
      if (proposal.patch.repeat !== undefined) {
        changes.push(
          proposal.patch.repeat && proposal.patch.repeat > 1
            ? `Multiplicador: ×${Math.round(proposal.patch.repeat)}`
            : "Multiplicador: ×1",
        );
      }
      const byItem = new Map<string, number>();
      for (const m of affected) {
        const name = itemsById.get(m.itemId)?.name ?? "Item";
        byItem.set(name, (byItem.get(name) ?? 0) + 1);
      }
      const details = [
        ...changes,
        ...[...byItem.entries()].map(
          ([name, count]) => `${name} (${plural(count, "marcação", "marcações")})`,
        ),
      ];
      const title =
        proposal.patch.locationId !== undefined && changes.length === 1
          ? "Atribuir a outro local"
          : `Alterar ${plural(affected.length, "marcação", "marcações")}`;
      return {
        action: "update",
        title,
        summary: `${changes.join(" · ")} (${plural(affected.length, "marcação", "marcações")})`,
        details,
      };
    }

    case "update_location": {
      const loc = proposal.locationId ? locationOf(project, proposal.locationId) : undefined;
      const changes: string[] = [];
      if (proposal.patch.name !== undefined) {
        changes.push(`Nome: ${loc?.name ?? "Local"} → ${proposal.patch.name.trim()}`);
      }
      if (proposal.patch.repeat !== undefined) {
        changes.push(
          proposal.patch.repeat && proposal.patch.repeat > 1
            ? `Multiplicador: ×${Math.round(proposal.patch.repeat)}`
            : "Multiplicador: ×1",
        );
      }
      if (proposal.patch.hidden !== undefined) {
        changes.push(proposal.patch.hidden ? "Ocultar contorno" : "Mostrar contorno");
      }
      if (proposal.patch.points !== undefined) {
        changes.push(`Ajustar contorno (${proposal.patch.points.length} vértices)`);
      }
      return {
        action: "update",
        title: `Alterar local: ${loc?.name ?? "Ambiente"}`,
        summary: changes.join(" · ") || "Alterar local",
        details: changes,
      };
    }

    case "update_item": {
      const item = itemsById.get(proposal.itemId);
      const changes: string[] = [];
      if (proposal.patch.name !== undefined) changes.push(`Nome: ${proposal.patch.name.trim()}`);
      if (proposal.patch.group !== undefined) changes.push(`Grupo: ${proposal.patch.group.trim()}`);
      if (proposal.patch.system !== undefined) {
        changes.push(
          proposal.patch.system
            ? `Disciplina: ${proposal.patch.system.trim()}`
            : "Remover disciplina",
        );
      }
      if (proposal.patch.unit !== undefined) {
        changes.push(
          proposal.patch.unit ? `Unidade: ${proposal.patch.unit.trim()}` : "Unidade padrão",
        );
      }
      if (proposal.patch.factor !== undefined) {
        changes.push(`Fator: ×${proposal.patch.factor ?? 1}`);
      }
      if (proposal.patch.vertical !== undefined) {
        changes.push(`Vertical: ${proposal.patch.vertical ?? 0} ${project.unit}`);
      }
      if (proposal.patch.manualQty !== undefined) {
        if (item?.derived === "vrf") {
          const qty = Math.max(1, Math.round(proposal.patch.manualQty ?? 1));
          changes.push(`Qtd. manual: ${qty}`);
        } else {
          const qty =
            proposal.patch.manualQty && proposal.patch.manualQty > 0 ? proposal.patch.manualQty : 0;
          changes.push(qty > 0 ? `Qtd. manual: ${qty}` : "Remover qtd. manual");
        }
      }
      if (proposal.patch.wastePct !== undefined) {
        changes.push(`Perda: ${proposal.patch.wastePct}%`);
      }
      return {
        action: "update",
        title: `Alterar item: ${item?.name ?? proposal.itemId}`,
        summary: changes.join(" · ") || "Alterar item",
        details: changes,
      };
    }

    case "update_system": {
      const scope = systemScopeOf(project, proposal.system);
      const from = scope?.name ?? proposal.system;
      const itemCount = scope?.items.length ?? 0;
      const measCount = scope?.measurements.length ?? 0;
      return {
        action: "update",
        title: `Renomear sistema: ${from} → ${proposal.newName}`,
        summary: `${plural(itemCount, "item", "itens")} · ${plural(measCount, "marcação", "marcações")}`,
        details: (scope?.items ?? []).map((i) => i.name),
      };
    }
  }
}
