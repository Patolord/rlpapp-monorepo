import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionArgs, FunctionReturnType } from "convex/server";

import { getErrorMessage } from "@/lib/errors";
import { checkInPayload, completePayload } from "@/lib/service-visit-form";
import {
  loadVisits,
  removeVisit,
  updateVisit,
  visitPhotoExists,
  visitPhotos,
  visitPhotoUri,
  visitsSnapshot,
  type ServiceVisit,
  type VisitPhoto,
} from "@/lib/service-visits";
import { uploadPhotos } from "@/lib/upload-photos";

// Envio das visitas: o check-in assim que há sinal (o escritório já vê o
// técnico no cliente) e a visita inteira depois do check-out.

type Field = typeof api.serviceOrdersField;
export type VisitApi = {
  checkIn: (args: FunctionArgs<Field["checkIn"]>) => Promise<FunctionReturnType<Field["checkIn"]>>;
  complete: (args: FunctionArgs<Field["complete"]>) => Promise<FunctionReturnType<Field["complete"]>>;
  generateUploadUrl: () => Promise<string>;
};

/** O que esta visita tem a enviar agora; `null` quando nada. Muda a cada etapa. */
export function visitSyncKey(visit: ServiceVisit): string | null {
  if (visit.finishedAt) return `${visit.clientId}:fim:${visit.finishedAt.at}`;
  return visit.checkInSent ? null : `${visit.clientId}:inicio`;
}

export async function listVisitsToSync(userId: string): Promise<ServiceVisit[]> {
  await loadVisits();
  return (visitsSnapshot() ?? []).filter((visit) => visit.userId === userId && visitSyncKey(visit) !== null);
}

function findVisit(clientId: string): ServiceVisit | undefined {
  return visitsSnapshot()?.find((visit) => visit.clientId === clientId);
}

function patchPhoto(visit: ServiceVisit, file: string, storageId: string): ServiceVisit {
  const patch = (photos: VisitPhoto[]) =>
    photos.map((photo) => (photo.file === file ? { ...photo, storageId } : photo));
  return {
    ...visit,
    answers: Object.fromEntries(
      Object.entries(visit.answers).map(([id, answer]) => [
        id,
        answer.photos ? { ...answer, photos: patch(answer.photos) } : answer,
      ])
    ),
    equipment: Object.fromEntries(
      Object.entries(visit.equipment).map(([id, check]) => [id, { ...check, photos: patch(check.photos) }])
    ),
    foundProblems: visit.foundProblems?.map((problem) => ({ ...problem, photos: patch(problem.photos) })),
  };
}

/** Sobe cada foto uma vez só: o id fica guardado, e uma nova tentativa continua de onde parou. */
async function uploadVisitPhotos(visit: ServiceVisit, send: VisitApi): Promise<void> {
  for (const photo of visitPhotos(visit)) {
    if (photo.storageId) continue;
    // Foto apagada do aparelho: a visita segue sem ela, em vez de travar a fila.
    if (!visitPhotoExists(photo)) continue;
    const [storageId] = await uploadPhotos(send.generateUploadUrl, [visitPhotoUri(photo)]);
    updateVisit(visit.clientId, (current) => patchPhoto(current, photo.file, storageId));
  }
}

/** Visitas sendo enviadas neste instante: não dá para reabrir no meio do envio. */
const sending = new Set<string>();

export function isVisitSending(clientId: string): boolean {
  return sending.has(clientId);
}

async function sendVisit(visit: ServiceVisit, send: VisitApi): Promise<void> {
  if (!visit.finishedAt) {
    const orderId = await send.checkIn(checkInPayload(visit));
    // A OS pode ter mudado de técnico enquanto isso: vale a que o servidor abriu.
    updateVisit(visit.clientId, (current) => ({ ...current, checkInSent: true, orderId }));
    return;
  }
  await uploadVisitPhotos(visit, send);
  const ready = findVisit(visit.clientId);
  if (!ready?.finishedAt) return;
  await send.complete(completePayload(ready, ready.finishedAt));
  await removeVisit(visit.clientId);
}

/** Envia tudo o que está pronto. Devolve `false` se a conexão caiu no meio. */
export async function syncServiceVisits(
  userId: string,
  send: VisitApi,
  attempted: Set<string>,
  isOnline: () => Promise<boolean>
): Promise<boolean> {
  for (const listed of await listVisitsToSync(userId)) {
    // Enquanto as anteriores subiam, esta pode ter sido descartada ou ter mudado
    // de etapa: a etapa nova fica para a próxima passada, que já foi pedida.
    const visit = findVisit(listed.clientId);
    const key = visit ? visitSyncKey(visit) : null;
    if (!visit || key === null || key !== visitSyncKey(listed)) continue;
    attempted.add(key);
    sending.add(visit.clientId);
    try {
      await sendVisit(visit, send);
    } catch (error) {
      console.error("Envio da visita falhou:", visit.clientId, error);
      if (!(await isOnline())) return false;
      // O check-in recusado não incomoda quem está preenchendo: ele vai junto
      // no check-out, que aí sim mostra o motivo.
      if (visit.finishedAt) {
        const message = getErrorMessage(error, "Não foi possível enviar esta visita");
        updateVisit(visit.clientId, (current) => ({ ...current, error: message }));
      }
    } finally {
      sending.delete(visit.clientId);
    }
  }
  return true;
}
