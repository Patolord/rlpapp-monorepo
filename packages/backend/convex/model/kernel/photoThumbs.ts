import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { notFound, ruleViolation } from "../../lib/domainErrors";

export const MAX_THUMB_BYTES = 200 * 1024;
/** A miniatura chega logo após a foto; depois disso ninguém troca a de outro registro. */
const REGISTER_WINDOW_MS = 10 * 60 * 1000;

async function findThumb(ctx: QueryCtx, photoId: Id<"_storage">) {
  return await ctx.db
    .query("photoThumbs")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .first();
}

/** Liga a miniatura à foto recém-enviada. Uma vez ligada, não muda. */
export async function registerThumb(
  ctx: MutationCtx,
  input: { photoId: Id<"_storage">; thumbId: Id<"_storage"> }
): Promise<void> {
  const [photo, thumb] = await Promise.all([
    ctx.db.system.get("_storage", input.photoId),
    ctx.db.system.get("_storage", input.thumbId),
  ]);
  if (!photo || !thumb) throw notFound("Foto não encontrada");
  const oldest = Date.now() - REGISTER_WINDOW_MS;
  if (photo._creationTime < oldest || thumb._creationTime < oldest) {
    throw ruleViolation("A miniatura só pode ser enviada junto com a foto");
  }
  if (thumb.size > MAX_THUMB_BYTES || !thumb.contentType?.startsWith("image/")) {
    throw ruleViolation("Miniatura inválida");
  }
  if (await findThumb(ctx, input.photoId)) return;
  await ctx.db.insert("photoThumbs", input);
}

/** URL da miniatura, ou `null` quando a foto não tem uma. */
export async function thumbUrlOf(
  ctx: QueryCtx,
  photoId: Id<"_storage"> | null | undefined
): Promise<string | null> {
  if (!photoId) return null;
  const row = await findThumb(ctx, photoId);
  return row ? await ctx.storage.getUrl(row.thumbId) : null;
}

/**
 * URLs das fotos que ainda existem e, na mesma ordem, as das miniaturas. O
 * campo das miniaturas some quando nenhuma foto tem uma.
 */
export async function photoLinks(
  ctx: QueryCtx,
  photoIds: Id<"_storage">[]
): Promise<{ photoUrls: string[]; photoThumbUrls?: (string | null)[] }> {
  const links = await Promise.all(
    photoIds.map(async (id) => {
      const [url, thumbUrl] = await Promise.all([ctx.storage.getUrl(id), thumbUrlOf(ctx, id)]);
      return { url, thumbUrl };
    })
  );
  const found = links.flatMap(({ url, thumbUrl }) => (url === null ? [] : [{ url, thumbUrl }]));
  const photoUrls = found.map((link) => link.url);
  return found.some((link) => link.thumbUrl !== null)
    ? { photoUrls, photoThumbUrls: found.map((link) => link.thumbUrl) }
    : { photoUrls };
}

/** Apaga a foto do storage junto com a miniatura dela. */
export async function deletePhoto(ctx: MutationCtx, photoId: Id<"_storage">): Promise<void> {
  const row = await findThumb(ctx, photoId);
  if (row) {
    await ctx.db.delete("photoThumbs", row._id);
    if (await ctx.db.system.get("_storage", row.thumbId)) await ctx.storage.delete(row.thumbId);
  }
  await ctx.storage.delete(photoId);
}
