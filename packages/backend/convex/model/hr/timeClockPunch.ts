/**
 * Marcação de ponto pelo app RLP: regras puras (checagem de cerca, hash da
 * cadeia interna de conferência e toque repetido). O hash legal do
 * comprovante (registro "7" do AFD) fica em `timeClockArp.ts`; o registro e a
 * tela de marcação, em `timeClockRegister.ts`.
 */

import { sha256Hex } from "@rlpapp/shared/sha256";
import type { GeofenceStatus } from "./timeClock";

export type { GeofenceStatus } from "./timeClock";

export const GEOFENCE_STATUS_LABEL: Record<GeofenceStatus, string> = {
  not_controlled: "Não controla",
  inside: "Dentro da cerca",
  outside: "Fora da cerca",
};

/** Raio padrão de uma cerca nova. */
export const DEFAULT_GEOFENCE_RADIUS_METERS = 200;
/**
 * Formatos aceitos na foto da marcação (o app envia JPEG). Só imagens raster:
 * SVG pode carregar script e é recusado no registro e na entrega.
 */
export const PUNCH_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export function isPunchPhotoType(contentType: string | null | undefined): boolean {
  const base = (contentType ?? "").split(";")[0]!.trim().toLowerCase();
  return (PUNCH_PHOTO_TYPES as readonly string[]).includes(base);
}

/** Foto capturada há mais tempo que isto não vale mais. */
export const PHOTO_MAX_AGE_MS = 5 * 60 * 1000;
/** Tolerância entre o relógio do aparelho e o do servidor. */
export const MAX_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;

export type GeofenceLike = {
  latitude: number;
  longitude: number;
  radiusMeters: number;
};

/** Raio aceito numa cerca de obra (metros). */
export const MIN_GEOFENCE_RADIUS_METERS = 20;
export const MAX_GEOFENCE_RADIUS_METERS = 5000;

const EARTH_RADIUS_METERS = 6_371_000;

/** Distância em metros entre duas coordenadas (haversine). */
export function distanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(a)));
}

export type GeofenceMatch<G extends GeofenceLike> = {
  status: GeofenceStatus;
  /** Cerca escolhida: a que contém o ponto ou, fora de todas, a mais próxima. */
  worksite: G | null;
  distanceMeters: number | null;
};

/**
 * Classifica uma posição contra as cercas ativas. Sem cercas cadastradas ou
 * sem posição, não há controle. Dentro de mais de uma, vence a mais próxima
 * do centro (desempate pelo menor raio).
 */
export function classifyGeofence<G extends GeofenceLike>(
  position: { latitude: number; longitude: number } | null | undefined,
  geofences: G[]
): GeofenceMatch<G> {
  if (!position || geofences.length === 0) {
    return { status: "not_controlled", worksite: null, distanceMeters: null };
  }
  let best: { worksite: G; distance: number; inside: boolean } | null = null;
  for (const geofence of geofences) {
    const distance = distanceMeters(
      position.latitude,
      position.longitude,
      geofence.latitude,
      geofence.longitude
    );
    const inside = distance <= Math.max(0, geofence.radiusMeters);
    if (
      !best ||
      (inside && !best.inside) ||
      (inside === best.inside &&
        (distance < best.distance ||
          (distance === best.distance && geofence.radiusMeters < best.worksite.radiusMeters)))
    ) {
      best = { worksite: geofence, distance, inside };
    }
  }
  if (!best) {
    return { status: "not_controlled", worksite: null, distanceMeters: null };
  }
  return {
    status: best.inside ? "inside" : "outside",
    worksite: best.worksite,
    distanceMeters: Math.round(best.distance),
  };
}

/** Marcação dentro da janela de repetição do mesmo usuário (vira alerta, não é recusada). */
export function isDuplicatePunch(
  lastPunchedAt: number | null | undefined,
  now: number,
  windowMinutes: number
): boolean {
  if (lastPunchedAt === null || lastPunchedAt === undefined) return false;
  if (!Number.isFinite(windowMinutes) || windowMinutes <= 0) return false;
  return now - lastPunchedAt < windowMinutes * 60 * 1000;
}

// ---------------------------------------------------------------------------
// Comprovante: NSR + hash
// ---------------------------------------------------------------------------

/** Identificador do empregador que entra no hash do comprovante. */
export const PUNCH_EMPLOYER_ID = "RLP ENGENHARIA";

/** Diferença entre o relógio do aparelho e o do servidor que vira alerta. */
export const DEVICE_CLOCK_ALERT_MS = 10 * 60 * 1000;
/** Marcação sem internet enviada depois disto vira alerta. */
export const OFFLINE_LATE_ALERT_MS = 7 * 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Hash da versão 1 (marcações antigas)
// ---------------------------------------------------------------------------

export type PunchHashInput = {
  nsr: number;
  employerId: string;
  /** Id de quem marcou (usuário do app). */
  personId: string;
  cpf?: string | null;
  punchedAt: number;
};

/** Texto canônico que entra no hash (uma linha, campos separados por "|"). */
export function punchHashPayload(input: PunchHashInput): string {
  return [
    String(input.nsr),
    input.employerId,
    input.personId,
    input.cpf ?? "",
    new Date(input.punchedAt).toISOString(),
  ].join("|");
}

export function buildPunchHash(input: PunchHashInput): string {
  return sha256Hex(punchHashPayload(input));
}

// ---------------------------------------------------------------------------
// Cadeia de hashes (versão 2)
// ---------------------------------------------------------------------------

/**
 * O que a marcação registrou e não muda depois (o tratamento do RH fica em
 * outra tabela). Tudo isto entra no hash da versão 2.
 */
export type ChainedPunchHashInput = {
  nsr: number;
  employerId: string;
  personId: string;
  punchedAt: number;
  capturedAt: number;
  latitude?: number | null;
  longitude?: number | null;
  accuracyMeters?: number | null;
  photoStorageId?: string | null;
  offline: boolean;
  declaredRole?: string | null;
  flags?: readonly string[] | null;
  /** Hash da marcação de NSR anterior ("" na primeira). */
  prevHash: string;
};

function optionalNumber(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

/** Texto canônico da versão 2 (uma linha, campos separados por "|"). */
export function chainedPunchHashPayload(input: ChainedPunchHashInput): string {
  return [
    "v2",
    String(input.nsr),
    input.employerId,
    input.personId,
    new Date(input.punchedAt).toISOString(),
    new Date(input.capturedAt).toISOString(),
    optionalNumber(input.latitude),
    optionalNumber(input.longitude),
    optionalNumber(input.accuracyMeters),
    input.photoStorageId ?? "",
    input.offline ? "1" : "0",
    input.declaredRole ?? "",
    (input.flags ?? []).join(","),
    input.prevHash,
  ].join("|");
}

export function buildChainedPunchHash(input: ChainedPunchHashInput): string {
  return sha256Hex(chainedPunchHashPayload(input));
}

