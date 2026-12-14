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
    await enqueueAddressLookup(ctx, { ...project, addressLookup: undefined });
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
//
// Uma fila só para todas as buscas: a obra fica com `addressLookup.status`
// "queued" e um único trabalhador (projectGeocoding.drain) atende uma obra de
// cada vez, com o intervalo que o serviço pede entre duas requisições. Como a
// fila é a própria obra, pedir duas vezes a mesma busca não a repete, e um
// endereço trocado na espera é o que acaba buscado.

/**
 * Por quanto tempo o trabalhador da fila é dado como vivo sem dar notícia:
 * cobre as duas buscas de uma obra (com e sem CEP) com folga. Passado isso, o
 * próximo pedido de busca põe outro para rodar.
 */
const WORKER_LEASE_MS = 60_000;
/** Obras da fila lidas por vez ao procurar a próxima. */
const CLAIM_SCAN = 20;

async function setWorkerLease(ctx: MutationCtx, leaseUntil: number): Promise<void> {
  const queue = await ctx.db.query("addressLookupQueue").first();
  if (queue) await ctx.db.patch("addressLookupQueue", queue._id, { leaseUntil });
  else await ctx.db.insert("addressLookupQueue", { leaseUntil });
}

/** Põe o trabalhador da fila para rodar, se não houver um vivo. */
async function ensureLookupWorker(ctx: MutationCtx): Promise<void> {
  const now = Date.now();
  const queue = await ctx.db.query("addressLookupQueue").first();
  if (queue && queue.leaseUntil > now) return;
  await setWorkerLease(ctx, now + WORKER_LEASE_MS);
  await ctx.scheduler.runAfter(0, internal.projectGeocoding.drain, {});
}

/** Agenda a próxima rodada do trabalhador, ou o encerra (`null`). */
async function continueLookupWorker(
  ctx: MutationCtx,
  next: { delayMs: number } | null
): Promise<void> {
  await setWorkerLease(ctx, next ? Date.now() + next.delayMs + WORKER_LEASE_MS : 0);
  if (next) {
    await ctx.scheduler.runAfter(next.delayMs, internal.projectGeocoding.drain, {});
  }
}

function queuedLookups(ctx: QueryCtx) {
  return ctx.db
    .query("projects")
    .withIndex("by_addressLookup_status_and_checkedAt", (q) =>
      q.eq("addressLookup.status", "queued")
    );
}

/** A obra ainda precisa da busca pelo endereço? */
function needsAddressLookup(project: Doc<"projects">): boolean {
  return (
    !isProjectArchived(project) &&
    Boolean(project.address) &&
    project.location?.source !== "manual"
  );
}

/**
 * Põe a obra na fila de busca. Quem já espera com o mesmo endereço mantém o
 * lugar: pedir de novo não gera outra busca.
 */
async function enqueueAddressLookup(
  ctx: MutationCtx,
  project: Pick<Doc<"projects">, "_id" | "address" | "addressLookup">
): Promise<void> {
  if (!project.address) return;
  const lookup = project.addressLookup;
  if (lookup?.status !== "queued" || lookup.address !== project.address) {
    await ctx.db.patch("projects", project._id, {
      addressLookup: { address: project.address, status: "queued", checkedAt: Date.now() },
    });
  }
  await ensureLookupWorker(ctx);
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
  if (project.location?.source === "manual") return;
  await enqueueAddressLookup(ctx, { ...project, addressLookup: undefined });
}

/** Obras por chamada de "localizar pelo endereço": ~4 min de buscas espaçadas. */
const MAX_LOOKUPS_PER_REQUEST = 100;

/**
 * Enfileira a busca das obras com endereço e sem posição. Entram primeiro as
 * que nunca foram buscadas e depois as que não deram certo, da tentativa mais
 * antiga para a mais nova: quem não é achado não segura a vez dos demais. As
 * que já estão na fila continuam nela e não contam de novo.
 */
export async function requestMissingAddressLookups(
  ctx: MutationCtx
): Promise<{ scheduled: number }> {
  const projects = await ctx.db.query("projects").order("desc").collect();
  /** 0 para o endereço nunca buscado; senão, quando foi a última tentativa. */
  const lastAttempt = ({ address, addressLookup }: Doc<"projects">) =>
    addressLookup && addressLookup.address === address ? addressLookup.checkedAt : 0;
  const missing = projects
    .filter(
      (project) =>
        needsAddressLookup(project) &&
        !projectPosition(project) &&
        !(
          project.addressLookup?.status === "queued" &&
          project.addressLookup.address === project.address
        )
    )
    .sort((a, b) => lastAttempt(a) - lastAttempt(b))
    .slice(0, MAX_LOOKUPS_PER_REQUEST);
  for (const project of missing) await enqueueAddressLookup(ctx, project);
  // Reanima a fila se sobrou alguém esperando de um trabalhador que parou.
  if (missing.length === 0 && (await queuedLookups(ctx).first())) {
    await ensureLookupWorker(ctx);
  }
  return { scheduled: missing.length };
}

/**
 * A próxima obra da fila, a que espera há mais tempo, com o endereço a buscar.
 * Tira da fila as que deixaram de precisar (arquivada, sem endereço, com pin
 * manual). Sem ninguém esperando, encerra o trabalhador e devolve `null`.
 */
export async function claimNextAddressLookup(
  ctx: MutationCtx
): Promise<{ projectId: Id<"projects">; address: string } | null> {
  const waiting = await queuedLookups(ctx).take(CLAIM_SCAN);
  for (const project of waiting) {
    if (needsAddressLookup(project) && project.address) {
      await setWorkerLease(ctx, Date.now() + WORKER_LEASE_MS);
      return { projectId: project._id, address: project.address };
    }
    await ctx.db.patch("projects", project._id, { addressLookup: undefined });
  }
  // Só havia obras a descartar nesta leva: se pode haver mais, roda de novo.
  await continueLookupWorker(ctx, waiting.length === CLAIM_SCAN ? { delayMs: 0 } : null);
  return null;
}

/**
 * Grava o resultado da busca e chama a próxima obra da fila, respeitando o
 * intervalo entre requisições ao serviço.
 */
export async function saveAddressLookup(
  ctx: MutationCtx,
  input: { projectId: Id<"projects">; address: string; result: AddressLookupResult }
): Promise<void> {
  const project = await ctx.db.get("projects", input.projectId);
  const now = Date.now();
  const { result } = input;
  if (project && project.addressLookup?.status === "queued") {
    if (!needsAddressLookup(project)) {
      await ctx.db.patch("projects", project._id, { addressLookup: undefined });
    } else if (project.address === input.address) {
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
    // Endereço trocado durante a busca: a obra segue na fila com o novo.
  }
  const more = await queuedLookups(ctx).first();
  await continueLookupWorker(ctx, more ? { delayMs: GEOCODER_SPACING_MS } : null);
}
