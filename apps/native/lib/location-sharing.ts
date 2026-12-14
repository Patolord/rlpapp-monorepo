/**
 * Localização em serviço no aparelho: a tarefa que envia a última posição
 * enquanto a pessoa trabalha, o que fica guardado (token e prazo) e o estado
 * que a tela de ponto mostra. Quem decide ligar e desligar é
 * `lib/use-location-sharing.ts`; as regras são as de
 * `@rlpapp/shared/rh/liveLocation` e o servidor tem a palavra final.
 *
 * O que este arquivo garante, mesmo com o app fora da tela:
 * - só a permissão "durante o uso": no Android a leitura roda num serviço em
 *   primeiro plano com aviso fixo; no iPhone, com o indicador de localização.
 *   A permissão "sempre" nunca é pedida;
 * - sem trajeto: de cada leva de posições sai só a mais nova, e o que não
 *   sobe (sem sinal) é descartado, sem fila;
 * - para sozinho: passou o prazo, ou o servidor respondeu 410, a tarefa
 *   encerra a leitura e apaga o token.
 */
import type { LiveLocationOffReason } from "@rlpapp/shared/rh/liveLocation";
import {
  LIVE_LOCATION_PING_DISTANCE_METERS,
  LIVE_LOCATION_PING_INTERVAL_MS,
} from "@rlpapp/shared/rh/liveLocation";
import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { AppState, Linking, Platform } from "react-native";

import { distanceMeters } from "@/lib/geo";

export const LOCATION_SHARING_TASK = "rlp-location-sharing";

/** Aviso fixo do Android enquanto a localização é compartilhada. */
export const LOCATION_SHARING_NOTIFICATION = {
  title: "Localização em serviço",
  body: "A RLP vê sua última posição enquanto você está em serviço. Para quando você marca a saída.",
} as const;

const SESSION_KEY = "rlp.location-sharing.session";
/**
 * A tarefa lê o token com o aparelho bloqueado: no iPhone isso pede o nível
 * "depois do primeiro desbloqueio". Só neste aparelho (fora de backup).
 */
const SESSION_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};
const POST_TIMEOUT_MS = 20_000;
/** Folga do intervalo: o sistema entrega a posição alguns segundos antes ou depois. */
const SEND_INTERVAL_MS = LIVE_LOCATION_PING_INTERVAL_MS - 30_000;
/** Piso entre dois envios, mesmo em movimento (com o app aberto as posições chegam em rajada). */
const MIN_SEND_GAP_MS = 30_000;
/**
 * Posição lida antes de o compartilhamento abrir não é enviada. A folga cobre
 * a leitura que a tela de ponto acabou de fazer para a marcação.
 */
const STALE_FIX_MS = 2 * 60 * 1000;

const supported = Platform.OS === "ios" || Platform.OS === "android";

/**
 * Um binário sem o módulo nativo (dev client antigo) não pode derrubar o app
 * na abertura: sem ele o compartilhamento só não liga.
 */
function loadTaskManager(): typeof import("expo-task-manager") | null {
  if (!supported) return null;
  try {
    return require("expo-task-manager") as typeof import("expo-task-manager");
  } catch {
    return null;
  }
}
const TaskManager = loadTaskManager();

// ---------------------------------------------------------------------------
// O que fica guardado no aparelho
// ---------------------------------------------------------------------------

export type LocationSharingSession = {
  /** Token dos envios (só o servidor conhece o hash). */
  token: string;
  /** Usuário (Clerk) que abriu o compartilhamento. */
  userId: string;
  /** `POST` dos envios (site HTTP do Convex). */
  endpoint: string;
  /** Abertura e prazo no relógio do servidor (o que a tela mostra). */
  startedAt: number;
  expiresAt: number;
  /**
   * Abertura no relógio do aparelho. O prazo é contado daqui (`stopAtOf`), para
   * um aparelho com a hora errada não parar tarde nem cedo demais.
   */
  openedAt: number;
};

/** Quando o aparelho para sozinho, no relógio dele. */
function stopAtOf(session: LocationSharingSession): number {
  return session.openedAt + (session.expiresAt - session.startedAt);
}

function isSession(value: unknown): value is LocationSharingSession {
  if (!value || typeof value !== "object") return false;
  const session = value as Record<string, unknown>;
  return (
    typeof session.token === "string" &&
    typeof session.userId === "string" &&
    typeof session.endpoint === "string" &&
    typeof session.startedAt === "number" &&
    typeof session.expiresAt === "number" &&
    typeof session.openedAt === "number"
  );
}

/** Cópia em memória (a tarefa roda a cada posição; o cofre é lido uma vez). */
let memory: LocationSharingSession | null | undefined;

async function readSession(): Promise<LocationSharingSession | null> {
  if (memory !== undefined) return memory;
  let stored: LocationSharingSession | null = null;
  try {
    const raw = await SecureStore.getItemAsync(SESSION_KEY, SESSION_OPTIONS);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    stored = isSession(parsed) ? parsed : null;
  } catch {
    stored = null;
  }
  // Alguém gravou ou apagou enquanto o cofre era lido: vale o mais novo.
  if (memory === undefined) memory = stored;
  return memory;
}

async function writeSession(session: LocationSharingSession): Promise<void> {
  memory = session;
  await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session), SESSION_OPTIONS);
}

async function clearSession(): Promise<void> {
  memory = null;
  await SecureStore.deleteItemAsync(SESSION_KEY, SESSION_OPTIONS).catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Estado para a tela
// ---------------------------------------------------------------------------

/** Motivos que só o aparelho conhece (os do servidor são `LiveLocationOffReason`). */
export type LocalOffReason =
  /** Sem a permissão de localização do sistema. */
  | "permission"
  /** Android: sem notificações não há aviso fixo, então não compartilha. */
  | "notifications"
  /** Localização do aparelho desligada. */
  | "location_off"
  /** O servidor encerrou (outro aparelho assumiu, o RH desligou e religou...). */
  | "ended"
  /** Não deu para iniciar neste aparelho. */
  | "unavailable";

export type LocationSharingOffReason = LiveLocationOffReason | LocalOffReason;

export type LocationSharingState = (
  | { status: "loading" }
  | {
      status: "sharing";
      userId: string;
      /** Relógio do servidor: "desde 08:02", "para às 14:02". */
      startedAt: number;
      expiresAt: number;
      /** Relógio do aparelho: quando ele para sozinho. */
      stopAt: number;
    }
  | { status: "off"; reason: LocationSharingOffReason | null; starting: boolean }
) & {
  /** Sobe a cada "Tentar de novo" da tela. */
  retry: number;
};

let state: LocationSharingState = supported
  ? { status: "loading", retry: 0 }
  : { status: "off", reason: null, starting: false, retry: 0 };
const listeners = new Set<() => void>();

function setState(next: LocationSharingState): void {
  state = next;
  for (const listener of listeners) listener();
}

function setOff(reason: LocationSharingOffReason | null, starting = false): void {
  setState({ status: "off", reason, starting, retry: state.retry });
}

function setSharing(session: LocationSharingSession): void {
  setState({
    status: "sharing",
    userId: session.userId,
    startedAt: session.startedAt,
    expiresAt: session.expiresAt,
    stopAt: stopAtOf(session),
    retry: state.retry,
  });
}

export function subscribeLocationSharing(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getLocationSharingState(): LocationSharingState {
  return state;
}

/** O servidor (ou uma checagem do aparelho) disse por que não compartilha. */
export function setLocationSharingOff(reason: LocationSharingOffReason | null): void {
  if (state.status !== "sharing") setOff(reason);
}

/** Marca que um pedido de início está em andamento (a tela mostra "Iniciando…"). */
export function setLocationSharingStarting(starting: boolean): void {
  if (state.status === "off") setOff(starting ? null : state.reason, starting);
}

/** "Tentar de novo" da tela: o sincronizador faz uma nova tentativa. */
export function retryLocationSharing(): void {
  setState({ ...state, retry: state.retry + 1 });
}

// ---------------------------------------------------------------------------
// Envio da posição
// ---------------------------------------------------------------------------

type Sample = {
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  capturedAt: number;
};

/** Última posição que o servidor aceitou (só em memória, para espaçar os envios). */
let lastSent: Sample | null = null;
/** Um envio por vez: a posição que chega durante outro envio é descartada. */
let sending = false;

function toSample(location: Location.LocationObject): Sample {
  const accuracy = location.coords.accuracy;
  return {
    latitude: location.coords.latitude,
    longitude: location.coords.longitude,
    accuracyMeters: typeof accuracy === "number" && accuracy >= 0 ? accuracy : undefined,
    capturedAt: Math.round(location.timestamp),
  };
}

/** A cada intervalo, ou antes se a pessoa se deslocou. */
function isDue(sample: Sample): boolean {
  if (!lastSent) return true;
  const elapsed = sample.capturedAt - lastSent.capturedAt;
  if (elapsed < MIN_SEND_GAP_MS) return false;
  if (elapsed >= SEND_INTERVAL_MS) return true;
  const moved = distanceMeters(
    lastSent.latitude,
    lastSent.longitude,
    sample.latitude,
    sample.longitude
  );
  return moved >= LIVE_LOCATION_PING_DISTANCE_METERS;
}

/** `ended`: o servidor encerrou o compartilhamento (410). Falha de rede não é erro: a posição é descartada. */
async function postSample(
  session: LocationSharingSession,
  sample: Sample
): Promise<"sent" | "ended" | "dropped"> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), POST_TIMEOUT_MS);
  try {
    const response = await fetch(session.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.token}`,
        "Content-Type": "application/json",
      },
      // `sentAt` deixa o servidor medir a idade da leitura sem depender de o
      // relógio do aparelho estar certo.
      body: JSON.stringify({ ...sample, sentAt: Date.now() }),
      signal: controller.signal,
    });
    if (response.status === 410) return "ended";
    return response.ok ? "sent" : "dropped";
  } catch {
    return "dropped";
  } finally {
    clearTimeout(timer);
  }
}

async function sendNewest(locations: Location.LocationObject[]): Promise<void> {
  const session = await readSession();
  if (!session) {
    // Leitura de pé sem token: nada a enviar, encerra.
    await stopUpdates();
    if (state.status !== "off") setOff(null);
    return;
  }
  if (Date.now() >= stopAtOf(session)) {
    await stopLocationSharing("limit_reached");
    return;
  }
  let newest: Sample | null = null;
  for (const location of locations) {
    const sample = toSample(location);
    if (!newest || sample.capturedAt > newest.capturedAt) newest = sample;
  }
  if (!newest || newest.capturedAt < session.openedAt - STALE_FIX_MS) return;
  if (sending || !isDue(newest)) return;
  sending = true;
  try {
    const result = await postSample(session, newest);
    // O compartilhamento pode ter sido trocado ou encerrado durante o envio.
    if (memory?.token !== session.token) return;
    if (result === "sent") lastSent = newest;
    if (result === "ended") await stopLocationSharing("ended");
  } finally {
    sending = false;
  }
}

// A tarefa precisa existir antes de o sistema entregar uma posição, inclusive
// quando ele acorda o app fora da tela: por isso fica no escopo do módulo, que
// o `app/_layout.tsx` importa.
TaskManager?.defineTask<{ locations?: Location.LocationObject[] }>(
  LOCATION_SHARING_TASK,
  async ({ data, error }) => {
    try {
      // Erro de leitura do sistema: ainda assim confere o prazo.
      await sendNewest(error ? [] : (data?.locations ?? []));
    } catch {
      // Nada aqui pode virar erro para a pessoa: o próximo envio tenta de novo.
    }
  }
);

// ---------------------------------------------------------------------------
// Ligar e desligar
// ---------------------------------------------------------------------------

function updateOptions(): Location.LocationTaskOptions {
  return {
    accuracy: Location.Accuracy.Balanced,
    // Sem filtro de distância: no Android o filtro se soma ao intervalo (parado,
    // o aparelho não acordaria nem para cumprir o prazo) e no iPhone é o único
    // gatilho. O deslocamento que antecipa um envio é conferido em `isDue`.
    timeInterval: LIVE_LOCATION_PING_INTERVAL_MS,
    // O iPhone não tem intervalo: fora da tela, entrega as posições em levas,
    // uma por intervalo. No Android o intervalo acima já espaça as leituras.
    ...(Platform.OS === "ios" ? { deferredUpdatesInterval: SEND_INTERVAL_MS } : null),
    // Pausada pelo iOS, a leitura não volta sozinha, e com a permissão
    // "durante o uso" o app não consegue religá-la fora da tela.
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.Other,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: LOCATION_SHARING_NOTIFICATION.title,
      notificationBody: LOCATION_SHARING_NOTIFICATION.body,
      killServiceOnDestroy: false,
    },
  };
}

async function stopUpdates(): Promise<void> {
  if (!supported) return;
  try {
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_SHARING_TASK)) {
      await Location.stopLocationUpdatesAsync(LOCATION_SHARING_TASK);
    }
  } catch {
    // A tarefa já não existia.
  }
}

/**
 * O que impede o compartilhamento neste aparelho agora, sem abrir nenhum
 * pedido de permissão (a tela de ponto pede a de localização por conta
 * própria, e dois pedidos ao mesmo tempo derrubariam um deles).
 */
export async function checkLocationSharingDevice(): Promise<LocalOffReason | null> {
  if (!supported || !TaskManager) return "unavailable";
  try {
    const location = await Location.getForegroundPermissionsAsync();
    if (!location.granted) return "permission";
    if (Platform.OS === "android") {
      const notifications = await Notifications.getPermissionsAsync();
      if (!notifications.granted) return "notifications";
    }
    if (!(await Location.hasServicesEnabledAsync())) return "location_off";
    return null;
  } catch {
    return "unavailable";
  }
}

/** Botão da tela: pede a permissão que falta, ou abre os ajustes se o sistema não pergunta mais. */
export async function requestLocationSharingPermission(
  kind: "permission" | "notifications"
): Promise<void> {
  try {
    const current =
      kind === "permission"
        ? await Location.getForegroundPermissionsAsync()
        : await Notifications.getPermissionsAsync();
    if (current.granted) return;
    if (!current.canAskAgain) {
      await Linking.openSettings();
      return;
    }
    if (kind === "permission") await Location.requestForegroundPermissionsAsync();
    else await Notifications.requestPermissionsAsync();
  } catch {
    // Sem resposta do sistema: a tela continua mostrando o que falta.
  }
}

/** Primeira posição logo ao abrir, sem esperar o primeiro intervalo. */
async function sendFirstPosition(session: LocationSharingSession): Promise<void> {
  try {
    // A tela de ponto acabou de ler a posição para a marcação: reaproveita.
    const location =
      (await Location.getLastKnownPositionAsync({ maxAge: STALE_FIX_MS })) ??
      (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
    if (memory?.token !== session.token) return;
    await sendNewest([location]);
  } catch {
    // A tarefa envia no próximo intervalo.
  }
}

/** A leitura já foi conferida (e religada, se preciso) desde que o app abriu. */
let verified = false;
let restartFailures = 0;

// Ligar, desligar e religar correm um de cada vez: um "parar" que chega no
// meio de um "ligar" espera e para depois, em vez de deixar a leitura de pé.
let chain: Promise<unknown> = Promise.resolve();

function inOrder<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task, task);
  chain = run.catch(() => undefined);
  return run;
}

/**
 * Liga a leitura com o token que `timeClockLocation.start` devolveu. Precisa
 * do app na tela (o Android só deixa abrir o serviço em primeiro plano assim).
 */
export function startLocationSharing(
  opened: Omit<LocationSharingSession, "openedAt">
): Promise<"sharing" | LocalOffReason> {
  return inOrder(async () => {
    const session: LocationSharingSession = { ...opened, openedAt: Date.now() };
    const blocked = await checkLocationSharingDevice();
    if (blocked) {
      setOff(blocked);
      return blocked;
    }
    try {
      await writeSession(session);
      lastSent = null;
      await Location.startLocationUpdatesAsync(LOCATION_SHARING_TASK, updateOptions());
    } catch {
      await stopUpdates();
      await clearSession();
      setOff("unavailable");
      return "unavailable";
    }
    verified = true;
    restartFailures = 0;
    setSharing(session);
    void sendFirstPosition(session);
    return "sharing";
  });
}

/**
 * Para a leitura e apaga o token, na hora e sem depender de rede. Avisar o
 * servidor (`timeClockLocation.stop`) é de quem chama.
 */
export function stopLocationSharing(
  reason: LocationSharingOffReason | null = null
): Promise<void> {
  return inOrder(async () => {
    lastSent = null;
    await stopUpdates();
    await clearSession();
    setOff(reason);
  });
}

/** Teto da espera pelo servidor no Sair: sem sinal, a saída da conta não fica presa. */
const SIGN_OUT_STOP_TIMEOUT_MS = 4_000;

/**
 * No Sair, antes de encerrar a sessão: para a leitura, apaga o token e pede
 * ao servidor para apagar a posição guardada. Nunca falha nem segura a saída.
 */
export async function endLocationSharingOnSignOut(
  stopOnServer: (args: Record<string, never>) => Promise<unknown>
): Promise<void> {
  try {
    const hadSession = (await readSession()) !== null;
    await stopLocationSharing(null);
    if (!hadSession) return;
    await Promise.race([
      stopOnServer({}),
      new Promise((resolve) => setTimeout(resolve, SIGN_OUT_STOP_TIMEOUT_MS)),
    ]);
  } catch {
    // O servidor apaga a posição no prazo de qualquer forma.
  }
}

/**
 * Com um compartilhamento aberto: confere se o aparelho ainda pode ler a
 * posição e se a tarefa segue de pé. Depois de o sistema matar o app, o
 * Android não religa o serviço em primeiro plano sozinho; com o app de volta
 * à tela, a leitura é religada com o mesmo token.
 */
export function verifyLocationSharing(): Promise<LocalOffReason | null> {
  return inOrder(async () => {
    // Já foi encerrado enquanto esta conferência esperava a vez.
    if (!(await readSession())) return null;
    const blocked = await checkLocationSharingDevice();
    if (blocked) return blocked;
    if (AppState.currentState !== "active") return null;
    try {
      if (verified && (await Location.hasStartedLocationUpdatesAsync(LOCATION_SHARING_TASK))) {
        return null;
      }
      await Location.startLocationUpdatesAsync(LOCATION_SHARING_TASK, updateOptions());
      verified = true;
      restartFailures = 0;
      return null;
    } catch {
      // Logo na abertura o Android pode ainda não ver o app na tela: a próxima
      // conferência tenta de novo antes de desistir.
      restartFailures += 1;
      return restartFailures >= 3 ? "unavailable" : null;
    }
  });
}

/** Ao abrir o app: o compartilhamento que estava de pé continua na tela; o vencido é apagado. */
async function hydrate(): Promise<void> {
  const session = await readSession();
  if (state.status !== "loading") return;
  if (!session) {
    setOff(null);
    return;
  }
  if (Date.now() >= stopAtOf(session)) {
    await stopLocationSharing("limit_reached");
    return;
  }
  setSharing(session);
}

if (supported) void hydrate();
