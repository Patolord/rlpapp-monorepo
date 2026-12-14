import { v } from "convex/values";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { projectStatus } from "../../schema/engineering";
import { type AddressLookupResult, GEOCODER_SPACING_MS } from "./addressGeocoder";
import { isProjectArchived, resolveCustomerLabel } from "./projects";

// Onde cada obra fica no mapa. A posição vem, nesta ordem, do pin marcado à
// mão, do centro da cerca do ponto ou do endereço achado pelo geocodificador.

export const projectMapPinValidator = v.object({
  projectId: v.id("projects"),
  name: v.string(),
  slug: v.string(),
  legacyNumber: v.union(v.number(), v.null()),
  status: v.union(projectStatus, v.null()),
  customerName: v.union(v.string(), v.null()),
  address: v.union(v.string(), v.null()),
  latitude: v.union(v.number(), v.null()),
  longitude: v.union(v.number(), v.null()),
  /** De onde veio a posição; `null` quando a obra ainda não está no mapa. */
  positionSource: v.union(
    v.literal("manual"),
    v.literal("geofence"),
    v.literal("geocoded"),
    v.null()
  ),
  /**
   * Para a obra sem posição: `not_requested` (endereço nunca buscado: use
   * projects:locateByAddress), `pending` (busca na fila), `not_found`,
   * `failed` (o serviço falhou) ou `null` (obra sem endereço).
   */
  lookupStatus: v.union(
    v.literal("not_requested"),
    v.literal("pending"),
    v.literal("not_found"),
    v.literal("failed"),
    v.null()
  ),
});

type ProjectPosition = {
  latitude: number;
  longitude: number;
  source: "manual" | "geofence" | "geocoded";
};

export function projectPosition(project: Doc<"projects">): ProjectPosition | null {
  const { location, geofence } = project;
  if (location?.source === "manual") {
    return { latitude: location.latitude, longitude: location.longitude, source: "manual" };
  }
  if (geofence) {
    return { latitude: geofence.latitude, longitude: geofence.longitude, source: "geofence" };
  }
  if (location) {
    return { latitude: location.latitude, longitude: location.longitude, source: "geocoded" };
  }
  return null;
}

function lookupStatus(project: Doc<"projects">) {
  if (!project.address) return null;
  const lookup = project.addressLookup;
  if (!lookup || lookup.address !== project.address || lookup.status === "found") {
    return "not_requested" as const;
  }
  return lookup.status === "queued" ? ("pending" as const) : lookup.status;
}

export async function listProjectMapPins(ctx: QueryCtx) {
  const projects = (await ctx.db.query("projects").order("desc").collect()).filter(
    (project) => !isProjectArchived(project)
  );
  const customerLabels = new Map<string, string | null>();
  return await Promise.all(
    projects.map(async (project) => {
      const position = projectPosition(project);
      return {
        projectId: project._id,
        name: project.name,
        slug: project.slug ?? project._id,
        legacyNumber: project.legacyNumber ?? null,
        status: project.status ?? null,
        customerName: await resolveCustomerLabel(ctx, project, customerLabels),
        address: project.address ?? null,
        latitude: position?.latitude ?? null,
        longitude: position?.longitude ?? null,
        positionSource: position?.source ?? null,
        lookupStatus: position ? null : lookupStatus(project),
      };
    })
  );
}

// --- Pin marcado à mão ---

export async function setProjectLocation(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    projectId: Id<"projects">;
    position: { latitude: number; longitude: number } | null;
  }
): Promise<void> {
  const project = await ctx.db.get("projects", input.projectId);
  if (!project) throw notFound("Obra não encontrada");
  if (isProjectArchived(project)) {
    throw ruleViolation("Obra arquivada — restaure antes de editar");
  }

  const { position } = input;
  if (position === null) {
    if (project.location?.source !== "manual") return;
    // Sem o pin manual, a obra volta a ser localizada pelo endereço.
    await ctx.db.patch("projects", project._id, {
      location: undefined,
      addressLookup: undefined,
    });
    await scheduleAddressLookup(ctx, project);
  } else {
    const { latitude, longitude } = position;
    if (
      !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180
    ) {
      throw ruleViolation("Posição inválida: latitude de -90 a 90 e longitude de -180 a 180");
    }
    await ctx.db.patch("projects", project._id, {
      location: { latitude, longitude, source: "manual", updatedAt: Date.now() },
    });
  }
  await logAudit(ctx, user, {
    action: "update",
    tableName: "projects",
    recordId: project._id,
    entityLabel: project.name,
    details: position ? "Posição no mapa marcada à mão" : "Posição manual no mapa removida",
  });
}

// --- Busca pelo endereço ---

/** Agenda a busca do endereço e deixa a obra marcada como "na fila". */
async function scheduleAddressLookup(
  ctx: MutationCtx,
  project: Pick<Doc<"projects">, "_id" | "address">,
  delayMs = 0
): Promise<void> {
  if (!project.address) return;
  await ctx.db.patch("projects", project._id, {
    addressLookup: { address: project.address, status: "queued", checkedAt: Date.now() },
  });
  await ctx.scheduler.runAfter(delayMs, internal.projectGeocoding.lookup, {
    projectId: project._id,
  });
}

/**
 * Chame depois de gravar um endereço novo na obra: a posição achada pelo
 * endereço antigo deixa de valer e o novo entra na fila de busca. O pin
 * marcado à mão fica como está.
 */
export async function onProjectAddressChanged(
  ctx: MutationCtx,
  projectId: Id<"projects">
): Promise<void> {
  const project = await ctx.db.get("projects", projectId);
  if (!project) return;
  await ctx.db.patch("projects", projectId, {
    ...(project.location?.source === "geocoded" ? { location: undefined } : {}),
    addressLookup: undefined,
  });
  await scheduleAddressLookup(ctx, project);
}

/** Obras por chamada de "localizar pelo endereço": ~4 min de buscas espaçadas. */
const MAX_LOOKUPS_PER_REQUEST = 100;

/**
 * Enfileira a busca das obras com endereço e sem posição (inclusive as que
 * falharam antes), uma de cada vez para respeitar o limite do serviço.
 */
export async function requestMissingAddressLookups(
  ctx: MutationCtx
): Promise<{ scheduled: number }> {
  const projects = await ctx.db.query("projects").order("desc").collect();
  const missing = projects
    .filter(
      (project) =>
        !isProjectArchived(project) && project.address && !projectPosition(project)
    )
    .slice(0, MAX_LOOKUPS_PER_REQUEST);
  // Cada obra pode fazer duas buscas (com e sem CEP).
  const spacing = GEOCODER_SPACING_MS * 2;
  for (const [index, project] of missing.entries()) {
    await scheduleAddressLookup(ctx, project, index * spacing);
  }
  return { scheduled: missing.length };
}

/** O endereço a buscar, ou `null` quando a obra não precisa mais da busca. */
export async function addressToLookUp(
  ctx: QueryCtx,
  projectId: Id<"projects">
): Promise<string | null> {
  const project = await ctx.db.get("projects", projectId);
  if (!project || isProjectArchived(project) || !project.address) return null;
  if (project.location?.source === "manual") return null;
  return project.address;
}

export async function saveAddressLookup(
  ctx: MutationCtx,
  input: { projectId: Id<"projects">; address: string; result: AddressLookupResult }
): Promise<void> {
  const project = await ctx.db.get("projects", input.projectId);
  // O endereço mudou (ou alguém marcou o pin) enquanto a busca rodava.
  if (!project || project.address !== input.address) return;
  if (project.location?.source === "manual") return;

  const now = Date.now();
  const { result } = input;
  await ctx.db.patch("projects", project._id, {
    addressLookup: { address: input.address, status: result.status, checkedAt: now },
    ...(result.status === "found"
      ? {
          location: {
            latitude: result.latitude,
            longitude: result.longitude,
            source: "geocoded" as const,
            updatedAt: now,
          },
        }
      : {}),
  });
}
