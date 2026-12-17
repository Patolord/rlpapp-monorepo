/**
 * Hora do servidor no aparelho (Portaria 671, Anexo IX, item 3: o coletor
 * mostra o relógio do REP-P). O app mede a diferença entre o servidor e o
 * relógio do aparelho numa ida e volta (`timeClockPunch.serverTime`) e mostra
 * o relógio do aparelho corrigido por ela. A regra da medição é a de
 * `@rlpapp/shared/rh/clockSync`.
 *
 * Guarda também o que a marcação sem internet leva para o servidor conferir o
 * relógio do aparelho (`clockEvidence`): o relógio monotônico do app
 * (`performance.now()`, que não muda quando alguém mexe no relógio do
 * aparelho, recomeça quando o app reabre e pode parar com o aparelho
 * dormindo), a execução do app e a última medição. A última medição fica
 * salva no aparelho: depois de reabrir sem internet, ela ainda corrige a tela
 * (como "não confirmada") e serve de referência para a marcação.
 *
 * Nada aqui precisa de módulo nativo novo: funciona por atualização OTA.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  deviceClockSample,
  preferClockSample,
  type DeviceClockSample,
  type OfflineClockEvidence,
} from "@rlpapp/shared/rh/clockSync";

const STORAGE_KEY = "rlp-server-clock";

/** Esta execução do app: o relógio monotônico só vale dentro dela. */
export const RUNTIME_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Relógio monotônico do app, em ms desde que ele abriu. */
export function elapsedNow(): number {
  return performance.now();
}

let current: DeviceClockSample | null = null;
let loaded = false;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function subscribeServerClock(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Carrega a última medição salva (de uma execução anterior), uma vez. */
export async function loadSavedClockSample(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    const saved = raw ? (JSON.parse(raw) as DeviceClockSample) : null;
    // Uma medição desta execução que chegou antes vale mais que a salva.
    if (saved && Number.isFinite(saved.offsetMs) && !current) {
      current = saved;
      notify();
    }
  } catch {
    // Sem medição salva: a tela mostra o relógio do aparelho como não conferido.
  }
}

/** Registra uma ida e volta ao servidor; descarta a que demorou demais. */
export function recordServerTime(trip: {
  sentAt: number;
  receivedAt: number;
  sentElapsedMs: number;
  receivedElapsedMs: number;
  serverAt: number;
}): void {
  const sample = deviceClockSample({ ...trip, runtimeId: RUNTIME_ID });
  if (!sample) return;
  const next = preferClockSample(current, sample);
  if (next === current) return;
  current = next;
  notify();
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => undefined);
}

export type ServerClockState = {
  /** Servidor menos aparelho; `null` = nunca medido neste aparelho. */
  offsetMs: number | null;
  /** Medido nesta execução do app (`false`: só a medição salva, de antes). */
  confirmed: boolean;
  /** Relógio do aparelho na medição. */
  measuredAt: number | null;
};

export function getServerClockState(): ServerClockState {
  return {
    offsetMs: current?.offsetMs ?? null,
    confirmed: current?.runtimeId === RUNTIME_ID,
    measuredAt: current?.measuredAt ?? null,
  };
}

/** Hora do servidor estimada agora (sem medição, o relógio do aparelho). */
export function serverNow(deviceNow = Date.now()): number {
  return deviceNow + (current?.offsetMs ?? 0);
}

/** O que a marcação guarda na fila, no toque em "Registrar ponto". */
export type CapturedClock = Pick<OfflineClockEvidence, "runtimeId" | "capturedElapsedMs" | "sample">;

export function captureClock(): CapturedClock {
  return {
    runtimeId: RUNTIME_ID,
    capturedElapsedMs: elapsedNow(),
    sample: current
      ? {
          offsetMs: current.offsetMs,
          uncertaintyMs: current.uncertaintyMs,
          serverAt: current.serverAt,
          elapsedMs: current.elapsedMs,
          runtimeId: current.runtimeId,
        }
      : undefined,
  };
}

/** A referência completa, preenchida na hora de enviar a marcação da fila. */
export function clockEvidenceForSend(captured: CapturedClock): OfflineClockEvidence {
  return {
    ...captured,
    sentAt: Date.now(),
    sentElapsedMs: elapsedNow(),
    sentRuntimeId: RUNTIME_ID,
  };
}
