/**
 * Files the job's documents (memorial, specification, equipment list...) chosen or dropped on
 * Takeoff Web: uploads them with the workspace, as the drawings are, files them on the takeoff
 * and saves it. Shared by the takeoff's files panel, the new-takeoff dialog and a drop on the window.
 */
import { errorMessage } from "@rlpapp/shared/errors";
import { useStore } from "../store";
import { documentFormat } from "./projectDocuments";
import { saveWebWorkspace, uploadWebDocumentFiles } from "./webWorkspace";

/** Upload and file the readable ones; returns how many were filed. */
export async function addWebDocuments(files: readonly File[]): Promise<number> {
  const { setStatus } = useStore.getState();
  const readable = files.filter((f) => documentFormat(f.name, f.type || undefined));
  if (readable.length < files.length) {
    setStatus("A IA lê PDF, XLSX, CSV e TXT: os outros arquivos ficaram de fora.");
  }
  if (readable.length === 0) return 0;
  setStatus(
    readable.length === 1
      ? `Enviando ${readable[0].name}…`
      : `Enviando ${readable.length} documentos…`,
  );
  try {
    const uploaded = await uploadWebDocumentFiles(readable);
    useStore.getState().addDocuments(uploaded);
    await saveWebWorkspace({ silent: true });
    setStatus(
      uploaded.length === 1
        ? "Documento adicionado."
        : `${uploaded.length} documentos adicionados.`,
    );
    return uploaded.length;
  } catch (e) {
    setStatus(`Não foi possível enviar o documento: ${errorMessage(e, String(e))}`);
    return 0;
  }
}
