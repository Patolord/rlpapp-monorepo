/**
 * Visitas das ordens de serviço guardadas no aparelho (AsyncStorage, uma chave
 * por visita): do check-in até o servidor confirmar o recebimento. Tudo o que o
 * técnico responde é salvo sozinho, então fechar o app ou ficar sem sinal não
 * perde nada. Com `finishedAt`, a visita está pronta e espera o envio
 * (`lib/service-visit-sync.ts`); o servidor é idempotente pelo `clientId`.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import type { PmocResult } from "@rlpapp/shared/manutencao/pmoc";
import type {
  FormQuestion,
  ServiceOrderOutcome,
  ServiceOrderType,
} from "@rlpapp/shared/manutencao/serviceOrders";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { Directory, File, Paths } from "expo-file-system";
import { AppState } from "react-native";

export type OpenServiceOrder = FunctionReturnType<typeof api.serviceOrdersField.agenda>["open"][number];
export type VisitPoint = FunctionArgs<typeof api.serviceOrdersField.checkIn>["checkIn"];
export type VisitSignature = NonNullable<
  FunctionArgs<typeof api.serviceOrdersField.complete>["technicianSignature"]
>;

/** Foto da visita: o nome do arquivo no aparelho e, depois de subir, o id no servidor. */
export type VisitPhoto = { file: string; storageId?: string };
export type VisitAnswer = { text?: string; options?: string[]; photos?: VisitPhoto[] };
export type VisitEquipmentCheck = {
  results: Record<string, PmocResult>;
  note?: string;
  photos: VisitPhoto[];
};
/** Algo a reparar, achado na visita: vira orçamento no escritório. */
export type VisitFoundProblem = {
  id: string;
  equipment?: string;
  description: string;
  stopped: boolean;
  photos: VisitPhoto[];
};
export type VisitForm = { _id: Id<"serviceOrderForms">; name: string; questions: FormQuestion[] };

export interface ServiceVisit {
  clientId: string;
  /** Dono da visita (Clerk): o aparelho pode ser de mais de uma pessoa. */
  userId: string;
  orderId?: Id<"serviceOrders">;
  orderNumber?: number;
  type: ServiceOrderType;
  customerId?: Id<"customers">;
  customerName: string;
  /** Local do cliente; ausente quando ninguém sabe qual é. */
  siteId?: Id<"maintenanceSites">;
  siteName?: string;
  address?: string;
  description?: string;
  checkIn: VisitPoint;
  /** O escritório já sabe do check-in. */
  checkInSent: boolean;
  /** O escritório escolheu o formulário desta OS: o técnico não troca. */
  formFixed?: boolean;
  /** Cópia do formulário do momento do check-in, para preencher sem sinal. */
  form?: VisitForm;
  answers: Record<string, VisitAnswer>;
  /** O que conferir numa visita de PMOC. */
  pmoc?: NonNullable<OpenServiceOrder["pmoc"]>;
  equipment: Record<string, VisitEquipmentCheck>;
  /** Ausente nas visitas começadas numa versão antiga do app. */
  foundProblems?: VisitFoundProblem[];
  report?: string;
  outcome?: ServiceOrderOutcome;
  pendingNote?: string;
  technicianSignature?: VisitSignature;
  customerSignature?: VisitSignature;
  /** Check-out: a visita terminou e está na fila de envio. */
  finishedAt?: VisitPoint;
  error?: string;
}

const KEY_PREFIX = "rlp-service-visit:";
const PHOTO_DIR = "service-visits";
const SAVE_DELAY_MS = 400;

// ---------------------------------------------------------------------------
// Memória + gravação
// ---------------------------------------------------------------------------

type Listener = () => void;
const listeners = new Set<Listener>();
const syncListeners = new Set<Listener>();

/** `null` até a primeira leitura do aparelho. */
let visits: readonly ServiceVisit[] | null = null;
let loading: Promise<void> | null = null;
const dirty = new Set<string>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let writes: Promise<void> = Promise.resolve();

export function subscribeVisits(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Avisa quando há check-in ou visita pronta para enviar (não a cada resposta). */
export function subscribeVisitSync(listener: Listener): () => void {
  syncListeners.add(listener);
  return () => syncListeners.delete(listener);
}

export function requestVisitSync(): void {
  for (const listener of syncListeners) listener();
}

export function visitsSnapshot(): readonly ServiceVisit[] | null {
  return visits;
}

function setVisits(next: readonly ServiceVisit[]): void {
  visits = next;
  for (const listener of listeners) listener();
}

async function readAll(): Promise<void> {
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(KEY_PREFIX));
  const found: ServiceVisit[] = [];
  for (const [key, raw] of await AsyncStorage.multiGet(keys)) {
    if (!raw) continue;
    try {
      found.push(JSON.parse(raw) as ServiceVisit);
    } catch (error) {
      console.warn("Visita ilegível no aparelho", key, error);
    }
  }
  setVisits(found.sort((a, b) => a.checkIn.at - b.checkIn.at));
}

export function loadVisits(): Promise<void> {
  loading ??= readAll().catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}

/** Grava já o que está só na memória. Rejeita se o aparelho não conseguir salvar. */
export function flushVisits(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  const ids = [...dirty];
  dirty.clear();
  const run = writes.then(async () => {
    for (const [index, id] of ids.entries()) {
      const visit = visits?.find((item) => item.clientId === id);
      try {
        if (visit) await AsyncStorage.setItem(KEY_PREFIX + id, JSON.stringify(visit));
        else await AsyncStorage.removeItem(KEY_PREFIX + id);
      } catch (error) {
        for (const pending of ids.slice(index)) dirty.add(pending);
        throw error;
      }
    }
  });
  writes = run.catch(() => undefined);
  return run;
}

function saveSoon(clientId: string): void {
  dirty.add(clientId);
  saveTimer ??= setTimeout(() => {
    flushVisits().catch((error) => console.warn("Visita não foi salva no aparelho", error));
  }, SAVE_DELAY_MS);
}

// O sistema pode encerrar o app em segundo plano: o que falta gravar vai antes.
AppState.addEventListener("change", (state) => {
  if (state !== "active" && dirty.size > 0) {
    flushVisits().catch((error) => console.warn("Visita não foi salva no aparelho", error));
  }
});

// ---------------------------------------------------------------------------
// Fotos
// ---------------------------------------------------------------------------

/**
 * Endereço da foto no aparelho. Guardamos só o nome do arquivo: no iPhone a
 * pasta do app muda de caminho a cada atualização.
 */
export function visitPhotoUri(photo: VisitPhoto): string {
  if (photo.file.includes("/")) return photo.file;
  return new File(Paths.document, PHOTO_DIR, photo.file).uri;
}

export function visitPhotoExists(photo: VisitPhoto): boolean {
  try {
    return new File(visitPhotoUri(photo)).exists;
  } catch {
    return false;
  }
}

/** Copia a foto do cache da câmera, que o sistema pode limpar, para a pasta das visitas. */
function keepPhoto(clientId: string, uri: string): VisitPhoto {
  try {
    const dir = new Directory(Paths.document, PHOTO_DIR);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const file = `${clientId}-${Math.random().toString(36).slice(2, 10)}.jpg`;
    new File(uri).copy(new File(dir, file));
    return { file };
  } catch (error) {
    console.warn("Não foi possível copiar a foto da visita", error);
    return { file: uri };
  }
}

function deletePhotos(photos: readonly VisitPhoto[]): void {
  for (const photo of photos) {
    if (photo.file.includes("/")) continue;
    try {
      const file = new File(visitPhotoUri(photo));
      if (file.exists) file.delete();
    } catch {
      // Um arquivo órfão não bloqueia a visita.
    }
  }
}

/** Aplica a lista nova do seletor: guarda as fotos que entraram e apaga as que saíram. */
export function replacePhotos(clientId: string, current: readonly VisitPhoto[], uris: string[]): VisitPhoto[] {
  const byUri = new Map(current.map((photo) => [visitPhotoUri(photo), photo]));
  deletePhotos(current.filter((photo) => !uris.includes(visitPhotoUri(photo))));
  return uris.map((uri) => byUri.get(uri) ?? keepPhoto(clientId, uri));
}

export function visitPhotos(visit: ServiceVisit): VisitPhoto[] {
  return [
    ...Object.values(visit.answers).flatMap((answer) => answer.photos ?? []),
    ...Object.values(visit.equipment).flatMap((check) => check.photos),
    ...(visit.foundProblems ?? []).flatMap((problem) => problem.photos),
  ];
}

// ---------------------------------------------------------------------------
// Operações
// ---------------------------------------------------------------------------

export function newVisitClientId(): string {
  return `os-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Começa uma visita (ou devolve a que já está no aparelho para a mesma OS) e só
 * termina depois de gravar: o check-in feito não se perde.
 */
export async function startVisit(
  input: Omit<ServiceVisit, "answers" | "equipment" | "finishedAt" | "error">
): Promise<ServiceVisit> {
  await loadVisits();
  const existing = visits?.find(
    (visit) =>
      visit.userId === input.userId &&
      (visit.clientId === input.clientId ||
        (input.orderId !== undefined && visit.orderId === input.orderId))
  );
  if (existing) return existing;
  const visit: ServiceVisit = { ...input, answers: {}, equipment: {} };
  setVisits([...(visits ?? []), visit]);
  dirty.add(visit.clientId);
  await flushVisits();
  requestVisitSync();
  return visit;
}

export function updateVisit(clientId: string, change: (visit: ServiceVisit) => ServiceVisit): void {
  if (!visits?.some((visit) => visit.clientId === clientId)) return;
  setVisits(visits.map((visit) => (visit.clientId === clientId ? change(visit) : visit)));
  saveSoon(clientId);
}

/** Check-out: a visita vai para a fila de envio. */
export async function finishVisit(clientId: string, checkOut: VisitPoint): Promise<void> {
  updateVisit(clientId, (visit) => ({ ...visit, finishedAt: checkOut, error: undefined }));
  try {
    await flushVisits();
  } catch (error) {
    updateVisit(clientId, (visit) => ({ ...visit, finishedAt: undefined }));
    throw error;
  }
  requestVisitSync();
}

/** Volta uma visita recusada pelo servidor para o preenchimento. */
export function reopenVisit(clientId: string): void {
  updateVisit(clientId, (visit) => ({ ...visit, finishedAt: undefined, error: undefined }));
}

export async function removeVisit(clientId: string): Promise<void> {
  const removed = visits?.find((visit) => visit.clientId === clientId);
  if (!removed) return;
  setVisits((visits ?? []).filter((visit) => visit.clientId !== clientId));
  dirty.add(clientId);
  await flushVisits();
  deletePhotos(visitPhotos(removed));
}
