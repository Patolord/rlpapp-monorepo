import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { compressPhoto, makeThumb } from "@/lib/compress-photo";

type StorageId = Id<"_storage">;

/** Mutação `photoThumbs.register`: liga a miniatura das listas à foto enviada. */
export type RegisterThumb = (input: {
  photoId: StorageId;
  thumbId: StorageId;
}) => Promise<unknown>;

async function uploadFile(
  generateUploadUrl: () => Promise<string>,
  file: File | Blob
): Promise<StorageId> {
  const url = await generateUploadUrl();
  const result = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": file.type || "image/jpeg" },
    body: file,
  });
  if (!result.ok) {
    throw new Error(`Falha no upload da foto (${result.status})`);
  }
  const { storageId } = (await result.json()) as { storageId: string };
  return storageId as StorageId;
}

/**
 * Reduz e sobe fotos para o Convex Storage; retorna os storage IDs. Com
 * `registerThumb`, manda também a miniatura usada nas listas.
 */
export async function uploadPhotos(
  generateUploadUrl: () => Promise<string>,
  files: (File | Blob)[],
  registerThumb?: RegisterThumb
): Promise<StorageId[]> {
  const ids: StorageId[] = [];
  for (const original of files) {
    const file = await compressPhoto(original);
    const photoId = await uploadFile(generateUploadUrl, file);
    ids.push(photoId);
    if (!registerThumb) continue;
    try {
      const thumb = await makeThumb(file);
      if (thumb) {
        await registerThumb({
          photoId,
          thumbId: await uploadFile(generateUploadUrl, thumb),
        });
      }
    } catch (error) {
      // Sem miniatura a lista mostra a própria foto: não vale perder o registro.
      console.warn("Miniatura da foto não foi enviada", error);
    }
  }
  return ids;
}
