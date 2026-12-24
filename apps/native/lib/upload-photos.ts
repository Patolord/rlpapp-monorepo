import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";

import { shrinkPhoto } from "@/lib/compress-photo";

type StorageId = Id<"_storage">;

type UploadPhotosOptions = {
  /** Envia o arquivo como está (foto do ponto, que é prova da marcação). */
  original?: boolean;
  /** Mutação `photoThumbs.register`: liga a miniatura das listas à foto enviada. */
  registerThumb?: (input: { photoId: StorageId; thumbId: StorageId }) => Promise<unknown>;
};

/** Só troca o arquivo se economizar de verdade. */
const MAX_RATIO = 0.85;

/** No React Native, `fetch(uri)` em um file:// resolve para um Blob. */
async function readBlob(uri: string): Promise<Blob> {
  return await (await fetch(uri)).blob();
}

async function uploadBlob(generateUploadUrl: () => Promise<string>, blob: Blob): Promise<StorageId> {
  const uploadUrl = await generateUploadUrl();
  const result = await fetch(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": blob.type || "image/jpeg" },
    body: blob,
  });
  if (!result.ok) {
    throw new Error(`Falha no upload da foto (${result.status})`);
  }
  const { storageId } = (await result.json()) as { storageId: string };
  return storageId as StorageId;
}

/**
 * Reduz e sobe fotos (URIs locais do aparelho) para o Convex Storage; retorna
 * os storage IDs.
 */
export async function uploadPhotos(
  generateUploadUrl: () => Promise<string>,
  uris: string[],
  { original = false, registerThumb }: UploadPhotosOptions = {}
): Promise<StorageId[]> {
  const ids: StorageId[] = [];
  for (const uri of uris) {
    const source = await readBlob(uri);
    const small = original ? null : await shrinkPhoto(uri);
    const reduced = small ? await readBlob(small.photo).catch(() => null) : null;
    const useReduced = reduced !== null && reduced.size > 0 && reduced.size <= source.size * MAX_RATIO;
    const photoId = await uploadBlob(generateUploadUrl, useReduced ? reduced : source);
    ids.push(photoId);
    if (!small || !registerThumb) continue;
    try {
      const thumbId = await uploadBlob(generateUploadUrl, await readBlob(small.thumb));
      await registerThumb({ photoId, thumbId });
    } catch (error) {
      // Sem miniatura a lista mostra a própria foto: não vale perder o registro.
      console.warn("Miniatura da foto não foi enviada", error);
    }
  }
  return ids;
}
