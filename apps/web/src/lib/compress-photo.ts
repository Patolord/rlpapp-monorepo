/** Maior lado da foto enviada: placa e número de série continuam legíveis. */
export const PHOTO_MAX_EDGE = 1920;
/** Miniatura das listas: cobre até uns 220 px de tela com densidade 2. */
export const THUMB_MAX_EDGE = 480;

const PHOTO_QUALITY = 0.8;
const THUMB_QUALITY = 0.7;
/** Abaixo disso o ganho não paga a perda de recomprimir. */
const MIN_BYTES = 300 * 1024;
/** Só troca o arquivo se economizar de verdade; também evita recomprimir em cadeia. */
const MAX_RATIO = 0.85;

/** Formato de saída por formato de entrada; o que não está aqui sobe como veio. */
const OUTPUT_TYPE: Record<string, string> = {
  "image/jpeg": "image/jpeg",
  // PNG pode ter transparência, que o JPEG perderia.
  "image/png": "image/webp",
  "image/heic": "image/jpeg",
  "image/heif": "image/jpeg",
};

export function outputTypeFor(type: string): string | null {
  return OUTPUT_TYPE[type.toLowerCase()] ?? null;
}

/** Dimensões com o maior lado limitado, sem nunca ampliar. */
export function fitWithin(
  width: number,
  height: number,
  maxEdge: number
): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Fica com a versão nova só quando ela é do tipo pedido e bem menor. */
export function pickSmaller(
  original: File | Blob,
  candidate: Blob | null,
  type: string
): File | Blob {
  // O Safari devolve PNG quando não sabe gerar o tipo pedido.
  if (!candidate || candidate.type !== type || candidate.size === 0) return original;
  return candidate.size <= original.size * MAX_RATIO ? candidate : original;
}

async function encode(
  image: HTMLImageElement,
  maxEdge: number,
  type: string,
  quality: number
): Promise<Blob | null> {
  const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight, maxEdge);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, type, quality)
  );
  // Devolve a memória na hora: o Safari do iPhone limita o total de canvas.
  canvas.width = 0;
  canvas.height = 0;
  return blob;
}

/** Decodifica por `<img>`, que já aplica a orientação do EXIF, e solta a memória no fim. */
async function withImage<T>(
  file: File | Blob,
  run: (image: HTMLImageElement) => Promise<T>
): Promise<T | null> {
  if (typeof document === "undefined") return null;
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return await run(image);
  } catch {
    // Formato que o navegador não abre (ex.: HEIC no Chrome).
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Reduz a foto antes de guardar ou enviar. Arquivo pequeno, PDF, SVG, GIF ou
 * formato que o navegador não abre volta intacto, e nunca volta algo maior.
 */
export async function compressPhoto(file: File | Blob): Promise<File | Blob> {
  const type = outputTypeFor(file.type);
  if (!type || file.size < MIN_BYTES) return file;
  const encoded = await withImage(file, (image) =>
    encode(image, PHOTO_MAX_EDGE, type, PHOTO_QUALITY)
  );
  return pickSmaller(file, encoded, type);
}

/** Uma de cada vez: várias fotos de 12 MP abertas juntas derrubam a aba no celular. */
export async function compressPhotos(
  files: readonly (File | Blob)[]
): Promise<(File | Blob)[]> {
  const compressed: (File | Blob)[] = [];
  for (const file of files) compressed.push(await compressPhoto(file));
  return compressed;
}

/** Miniatura para listas, ou `null` quando não compensa ou não dá para gerar. */
export async function makeThumb(file: File | Blob): Promise<Blob | null> {
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") return null;
  // Transparência só sobrevive em WebP; foto comum vai de JPEG, que todo aparelho gera.
  const type = file.type === "image/jpeg" ? "image/jpeg" : "image/webp";
  const encoded = await withImage(file, (image) =>
    encode(image, THUMB_MAX_EDGE, type, THUMB_QUALITY)
  );
  if (!encoded || encoded.type !== type) return null;
  return encoded.size <= file.size / 2 ? encoded : null;
}
