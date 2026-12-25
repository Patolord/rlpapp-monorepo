import { omitNulls } from "@rlpapp/shared/compactRow";
import type { Infer, ObjectType } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { activeUsersWithRole, notify, plural } from "../notifications/notify";
import {
  publishDesktopBudget,
  type publishDesktopBudgetArgs,
  type PublishDesktopBudgetResult,
} from "./desktopBudget";
import {
  removeDesktopBudget,
  removeDesktopTakeoff,
  type RemoveDesktopBudgetResult,
} from "./desktopBudgetRemoval";
import { toTakeoffItemView, type PriceLookupCache } from "./takeoffItems";
import type { takeoffLeanValidator } from "./takeoffValidators";
import { notFound, ruleViolation } from "../../lib/domainErrors";

/** Takeoffs: lista, detalhe com linhas, criação manual e envios do desktop. */

async function takeoffSummary(
  ctx: { db: QueryCtx["db"] },
  t: Doc<"takeoffs">,
  itemCount: number
) {
  let projectName: string | null = null;
  let projectSlug: string | null = null;
  if (t.projectId) {
    const project = await ctx.db.get("projects", t.projectId);
    projectName = project?.name ?? null;
    projectSlug = project ? (project.slug ?? project._id) : null;
  }
  let publishedByName: string | null = null;
  if (t.publishedByUserId) {
    const user = await ctx.db.get("users", t.publishedByUserId);
    publishedByName = user?.name ?? null;
  }
  return {
    _id: t._id,
    _creationTime: t._creationTime,
    projectId: t.projectId ?? null,
    projectName,
    projectSlug,
    name: t.name,
    status: t.status ?? null,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt ?? null,
    itemCount,
    source: t.source ?? null,
    externalId: t.externalId ?? null,
    budget: t.budget ?? null,
    publishedAt: t.publishedAt ?? null,
    publishedByName,
  };
}

export async function listTakeoffs(
  ctx: QueryCtx,
  input: { projectId?: Id<"projects"> }
) {
  const takeoffs = input.projectId
    ? await ctx.db
        .query("takeoffs")
        .withIndex("by_project", (q) => q.eq("projectId", input.projectId))
        .order("desc")
        .collect()
    : await ctx.db.query("takeoffs").order("desc").collect();

  const out = [];
  for (const t of takeoffs) {
    const items = await ctx.db
      .query("takeoffItems")
      .withIndex("by_takeoff", (q) => q.eq("takeoffId", t._id))
      .collect();
    out.push(await takeoffSummary(ctx, t, items.length));
  }
  return out;
}

export async function getTakeoffWithItems(
  ctx: QueryCtx,
  input: { takeoffId: Id<"takeoffs">; now: number }
) {
  const takeoff = await ctx.db.get("takeoffs", input.takeoffId);
  if (!takeoff) return null;

  const items = await ctx.db
    .query("takeoffItems")
    .withIndex("by_takeoff", (q) => q.eq("takeoffId", input.takeoffId))
    .collect();
  // Linhas do desktop na ordem da planilha; as manuais seguem pela criação.
  items.sort(
    (a, b) =>
      (a.sortOrder ?? Number.MAX_SAFE_INTEGER) -
      (b.sortOrder ?? Number.MAX_SAFE_INTEGER)
  );

  // Orçamentos do desktop têm centenas de linhas: a busca por descrição
  // (sem material) lê os eventos recentes uma vez só.
  const priceCache: PriceLookupCache = {};
  const itemsOut = [];
  for (const item of items) {
    itemsOut.push(await toTakeoffItemView(ctx, item, input.now, priceCache));
  }

  return {
    takeoff: await takeoffSummary(ctx, takeoff, itemsOut.length),
    items: itemsOut,
  };
}

/** `listTakeoffs` sem o que as listas não mostram (`budget`, `externalId`). */
export async function listTakeoffSummaries(
  ctx: QueryCtx,
  input: { projectId?: Id<"projects"> }
) {
  return (await listTakeoffs(ctx, input)).map((t) => ({
    _id: t._id,
    projectId: t.projectId,
    projectName: t.projectName,
    projectSlug: t.projectSlug,
    name: t.name,
    status: t.status,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    itemCount: t.itemCount,
    source: t.source,
    publishedAt: t.publishedAt,
    publishedByName: t.publishedByName,
  }));
}

/** O takeoff das telas (`takeoffLeanValidator`); não depende da hora. */
export async function getTakeoffLean(
  ctx: QueryCtx,
  takeoffId: Id<"takeoffs">
): Promise<Infer<typeof takeoffLeanValidator> | null> {
  const detail = await getTakeoffWithItems(ctx, { takeoffId, now: 0 });
  if (!detail) return null;

  const labels: string[] = [];
  const positions = new Map<string, number>();
  const labelOf = (text: string): number => {
    let position = positions.get(text);
    if (position === undefined) {
      position = labels.push(text) - 1;
      positions.set(text, position);
    }
    return position;
  };

  const items = detail.items.map((item) =>
    omitNulls({
      _id: item._id,
      rawDescription: item.rawDescription,
      quantity: item.quantity,
      unit: item.unit,
      materialId: item.materialId,
      materialName: item.materialName,
      customDimensions: item.customDimensions,
      customSpecification: item.customSpecification,
      estimatedUnitPriceCents: item.estimatedUnitPriceCents,
      notes: item.notes,
      status: item.status,
      laborUnitPriceCents: item.laborUnitPriceCents,
      materialTotalCents: item.materialTotalCents,
      laborTotalCents: item.laborTotalCents,
      externalRemovedAt: item.externalRemovedAt,
      sheet: item.sheet === null ? null : labelOf(item.sheet),
      section: item.section === null ? null : labelOf(item.section),
      latestPrices:
        item.latestPrices.length === 0
          ? null
          : item.latestPrices.map((price) => ({
              supplier: labelOf(price.supplierName),
              unitPriceCents: price.unitPriceCents,
              occurredAt: price.occurredAt,
            })),
      quotes:
        item.quotes.length === 0
          ? null
          : item.quotes.map((quote) => ({
              _id: quote._id,
              supplier: labelOf(quote.supplierName),
              unitPriceCents: quote.unitPriceCents,
              occurredAt: quote.occurredAt,
              versusEstimate: quote.versusEstimate ?? undefined,
            })),
    })
  );
  return { takeoff: detail.takeoff, labels, items };
}

export async function createTakeoff(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { projectId?: Id<"projects">; name: string }
): Promise<Id<"takeoffs">> {
  const name = input.name.trim();
  if (!name) throw ruleViolation("Informe o nome do takeoff");

  if (input.projectId) {
    const project = await ctx.db.get("projects", input.projectId);
    if (!project) throw notFound("Obra não encontrada");
  }

  const now = Date.now();
  const takeoffId = await ctx.db.insert("takeoffs", {
    projectId: input.projectId,
    name,
    status: "draft",
    createdAt: now,
    updatedAt: now,
    createdByUserId: user._id,
  });

  await logAudit(ctx, user, {
    action: "create",
    tableName: "takeoffs",
    recordId: takeoffId,
    details: name,
  });

  return takeoffId;
}

export type PublishTakeoffFromDesktopInput = ObjectType<
  typeof publishDesktopBudgetArgs
>;

/** Publica o orçamento enviado pelo desktop (`publishDesktopBudget`) e audita. */
export async function publishTakeoffFromDesktop(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: PublishTakeoffFromDesktopInput
): Promise<PublishDesktopBudgetResult> {
  const result = await publishDesktopBudget(ctx, user, input);
  await logAudit(ctx, user, {
    action: result.created ? "create" : "update",
    tableName: "takeoffs",
    recordId: result.takeoffId,
    entityLabel: input.name.trim(),
    source: "desktop",
    details:
      `Orçamento desktop publicado: ${result.inserted} novas, ` +
      `${result.updated} atualizadas, ${result.removed} removidas, ` +
      `${result.kept.length} mantidas pela Compras`,
  });

  // N12: a Compras fica sabendo do orçamento novo (ou que mudou).
  const changed = result.inserted + result.updated + result.removed;
  const takeoff = await ctx.db.get("takeoffs", result.takeoffId);
  // Sem obra, o cliente ainda não aprovou: a Compras é avisada na aprovação.
  if (takeoff?.projectId && (result.created || changed > 0)) {
    const project = await ctx.db.get("projects", takeoff.projectId);
    const name = input.name.trim();
    const params: Record<string, string> = { takeoffId: result.takeoffId };
    if (project) params.projectId = project._id;
    await notify(
      ctx,
      await activeUsersWithRole(ctx, "compras"),
      {
        kind: "N12",
        category: "compras_estoque",
        title: `${result.created ? "Orçamento publicado" : "Orçamento atualizado"}${project ? ` · ${project.name}` : ""}`,
        body: result.created
          ? `"${name}" chegou do app Takeoff com ${plural(input.lines.length, "item", "itens")}.`
          : `"${name}" mudou no app Takeoff: ${plural(changed, "linha alterada", "linhas alteradas")}.`,
        target: "takeoff",
        params,
        projectId: project?._id,
      },
      { actorId: user._id }
    );
  }
  return result;
}

/** O desktop desfaz um envio, pelo `externalId` (`removeDesktopBudget`). */
export async function removeTakeoffFromDesktop(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { externalId: string }
): Promise<RemoveDesktopBudgetResult> {
  const result = await removeDesktopBudget(ctx, input);
  await logAudit(ctx, user, {
    action: "delete",
    tableName: "takeoffs",
    recordId: result.takeoffId,
    entityLabel: result.name,
    source: "desktop",
    details:
      `Orçamento desktop removido pelo app desktop: ` +
      `${result.removedLines} linhas apagadas` +
      (result.projectName ? ` (obra ${result.projectName})` : ""),
  });
  return result;
}

/** O app remove um orçamento do desktop pelo id (`removeDesktopTakeoff`). */
export async function removeDesktopTakeoffInApp(
  ctx: MutationCtx,
  user: Doc<"users">,
  takeoffId: Id<"takeoffs">
): Promise<RemoveDesktopBudgetResult> {
  const result = await removeDesktopTakeoff(ctx, takeoffId);
  await logAudit(ctx, user, {
    action: "delete",
    tableName: "takeoffs",
    recordId: result.takeoffId,
    entityLabel: result.name,
    details:
      `Orçamento desktop removido no app: ` +
      `${result.removedLines} linhas apagadas` +
      (result.projectName ? ` (obra ${result.projectName})` : ""),
  });
  return result;
}
