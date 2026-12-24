import { requireOptionalNativeModule } from "expo";
import type { ImageManipulator, SaveFormat } from "expo-image-manipulator";

/** Maior lado da foto enviada (o mesmo do web): placa e número de série continuam legíveis. */
const PHOTO_MAX_EDGE = 1920;
const PHOTO_QUALITY = 0.8;
/** Miniatura das listas. */
const THUMB_MAX_EDGE = 480;
const THUMB_QUALITY = 0.7;
const JPEG = "jpeg" as SaveFormat;

/**
 * O módulo pode faltar no app instalado que recebeu só a atualização pela
 * internet. Por isso a busca é opcional e o pacote entra só como tipo:
 * importar o código dele derruba o app antigo.
 */
function imageManipulator(): typeof ImageManipulator | null {
  return requireOptionalNativeModule<typeof ImageManipulator>("ExpoImageManipulator");
}

/** Grava versões JPEG reduzidas da foto; `null` quando o aparelho não consegue. */
export async function shrinkPhoto(uri: string): Promise<{ photo: string; thumb: string } | null> {
  const manipulator = imageManipulator();
  if (!manipulator) return null;
  const release: { release: () => void }[] = [];
  try {
    const context = manipulator.manipulate(uri);
    release.push(context);
    // Renderizada, a foto já vem com a orientação aplicada e as medidas certas.
    const full = await context.renderAsync();
    release.push(full);

    const save = async (maxEdge: number, compress: number): Promise<string> => {
      if (Math.max(full.width, full.height) <= maxEdge) {
        return (await full.saveAsync({ format: JPEG, compress })).uri;
      }
      const resize = manipulator.manipulate(full);
      release.push(resize);
      resize.resize(full.width >= full.height ? { width: maxEdge } : { height: maxEdge });
      const image = await resize.renderAsync();
      release.push(image);
      return (await image.saveAsync({ format: JPEG, compress })).uri;
    };

    return {
      photo: await save(PHOTO_MAX_EDGE, PHOTO_QUALITY),
      thumb: await save(THUMB_MAX_EDGE, THUMB_QUALITY),
    };
  } catch (error) {
    console.warn("Não foi possível reduzir a foto; enviando a original", error);
    return null;
  } finally {
    for (const item of release) item.release();
  }
}
