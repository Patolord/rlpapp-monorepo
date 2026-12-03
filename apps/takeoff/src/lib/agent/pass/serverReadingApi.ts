/**
 * The backend's side of the reading on the server as the signed-in user, in the shape
 * serverReading.ts takes. As with serverApi.ts, each call is made when it is used: the editor
 * outside the web never gets here.
 */
import {
  agentReadingUploadUrlsAsUser,
  fetchAgentReadingResultAsUser,
  getAgentPassAsUser,
  registerAgentReadingPageAsUser,
  reportAgentReadingPagesAsUser,
  skipAgentReadingAsUser,
} from "../../account/convex";
import { getWebHost } from "../../webHost";
import type { ReadingApi } from "./pageUpload";

/** Store one picture at a Convex upload URL (the same exchange as a workspace file's upload). */
async function uploadPicture(
  url: string,
  bytes: Uint8Array,
  mimeType: string,
  signal?: AbortSignal,
): Promise<string> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": mimeType },
    body: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType }),
    signal,
  });
  if (!res.ok) throw new Error(`Falha no envio da imagem (HTTP ${res.status})`);
  const json = (await res.json()) as { storageId?: unknown };
  if (typeof json.storageId !== "string" || !json.storageId) {
    throw new Error("Resposta inválida do armazenamento ao enviar a imagem");
  }
  return json.storageId;
}

export const serverReadingApi: ReadingApi = {
  get: (passId) => getAgentPassAsUser(passId),
  get watch() {
    return getWebHost()?.watchAgentPass;
  },
  uploadUrls: (passId, count) => agentReadingUploadUrlsAsUser(passId, count),
  upload: uploadPicture,
  registerPage: (page) => registerAgentReadingPageAsUser(page),
  reportPages: (passId) => reportAgentReadingPagesAsUser(passId),
  skip: (passId, reason) => skipAgentReadingAsUser(passId, reason),
  result: (passId) => fetchAgentReadingResultAsUser(passId),
};
