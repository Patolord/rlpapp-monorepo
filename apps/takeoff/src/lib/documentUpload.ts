/**
 * Files the job's documents (memorial, specification, equipment list...) chosen or dropped on
 * Takeoff Web: uploads them with the workspace, as the drawings are, files them on the takeoff
 * and saves it. Shared by the takeoff's files panel, the new-takeoff dialog and a drop on the window.
 */
import { errorMessage } from "@rlpapp/shared/errors";
import { useStore } from "../store";
import { documentFormat } from "./projectDocuments";
import { saveWebWorkspace, uploadWebDocumentFiles } from "./webWorkspace";

/**
 * Upload and file the readable ones. `filed` is how many are on the takeoff now (0 when the
 * upload failed); `saved` is whether the takeoff with them was saved to the cloud.
 */
export async function addWebDocuments(
  files: readonly File[],
): Promise<{ filed: number; saved: boolean }> {
  const { setStatus } = useStore.getState();
  const readable = files.filter((f) => documentFormat(f.name, f.type || undefined));
  if (readable.length < files.length) {
    setStatus("A IA lê PDF, XLSX, CSV e TXT: os outros arquivos ficaram de fora.");
  }
  if (readable.length === 0) return { filed: 0, saved: false };
  setStatus(
    readable.length === 1
      ? `Enviando ${readable[0].name}…`
      : `Enviando ${readable.length} documentos…`,
  );
  let filed = 0;
  try {
    const uploaded = await uploadWebDocumentFiles(readable);
    useStore.getState().addDocuments(uploaded);
    filed = uploaded.length;
  } catch (e) {
    setStatus(`Não foi possível enviar o documento: ${errorMessage(e, String(e))}`);
    return { filed: 0, saved: false };
  }
  const saved = await saveWebWorkspace({ silent: true });
  const what = filed === 1 ? "Documento adicionado" : `${filed} documentos adicionados`;
  setStatus(
    saved
      ? `${what}.`
      : `${what}, mas o takeoff não foi salvo na nuvem: salve com Ctrl+S para não perdê-los.`,
  );
  return { filed, saved };
}
