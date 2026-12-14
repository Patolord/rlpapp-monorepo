/**
 * Localização em serviço no painel: junta as pessoas do ponto de hoje com a
 * posição em tempo real de quem compartilha e diz, em palavras, de onde vem a
 * posição desenhada no mapa. As regras do recurso (prazos, o que é posição
 * antiga) moram em `@rlpapp/shared/rh/liveLocation`.
 */

import type { api } from "@rlpapp/backend/convex/_generated/api";
import {
  formatLocationAge,
  liveLocationAge,
  sharesLocationWhen,
  type LiveLocationAge,
} from "@rlpapp/shared/rh/liveLocation";
import type { FunctionReturnType } from "convex/server";

import { BRT_TIME_ZONE, formatTime, type LiveStatus } from "./time-clock";

/** Uma linha de `timeClockLocation.listLive`: a última posição de quem está em serviço. */
export type LiveLocationRow = FunctionReturnType<typeof api.timeClockLocation.listLive>[number];

/** Quando a posição em tempo real foi lida e com que precisão. */
export type LiveFix = Pick<LiveLocationRow, "capturedAt" | "accuracyMeters">;

/**
 * De quanto em quanto tempo as telas com mapa renovam o "há 3 min" (o envio
 * novo chega sozinho pelo Convex; isto só envelhece o texto).
 */
export const LIVE_LOCATION_CLOCK_MS = 30_000;

type PunchPositioned = {
  userId: string;
  status: LiveStatus;
  /** Posição da última marcação de ponto de hoje. */
  latitude: number | null;
  longitude: number | null;
};

/**
 * Pessoas do ponto com a posição que o mapa desenha: quem tem posição em
 * tempo real (`live` preenchido) vai para ela; os demais ficam na da última
 * marcação. Uma linha de quem não está trabalhando (almoço, saída) é ignorada:
 * fora de serviço ninguém é localizado, mesmo que o painel receba as duas
 * consultas em momentos diferentes.
 */
export function withLivePositions<T extends PunchPositioned>(
  people: readonly T[],
  rows: readonly LiveLocationRow[]
): Array<T & { live: LiveFix | null }> {
  const latest = new Map<string, LiveLocationRow>();
  for (const row of rows) {
    const known = latest.get(row.userId);
    if (!known || row.capturedAt > known.capturedAt) latest.set(row.userId, row);
  }
  return people.map((person) => {
    const row = sharesLocationWhen(person.status) ? latest.get(person.userId) : undefined;
    if (!row) return { ...person, live: null };
    return {
      ...person,
      latitude: row.latitude,
      longitude: row.longitude,
      live: { capturedAt: row.capturedAt, accuracyMeters: row.accuracyMeters },
    };
  });
}

/** De onde vem a posição desenhada e como dizer isso a quem olha o mapa. */
export type PositionDescription =
  | {
      source: "live";
      /** `stale`: o app não manda posição há um tempo; o mapa mostra como antiga. */
      age: LiveLocationAge;
      /** "Posição há 3 min", "Posição antiga, há 22 min". */
      label: string;
      /** "precisão de 12 m"; `null` quando o aparelho não informou. */
      accuracy: string | null;
    }
  | {
      source: "punch";
      /** "Última marcação às 08:02". */
      label: string;
    };

function accuracyLabel(meters: number | null): string | null {
  if (meters === null || !Number.isFinite(meters) || meters < 0) return null;
  if (meters >= 1000) {
    return `precisão de ${(meters / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km`;
  }
  return `precisão de ${Math.max(1, Math.round(meters))} m`;
}

/**
 * Descreve a posição de uma pessoa no mapa; `null` para quem não tem posição
 * nenhuma (marcação sem GPS e sem localização em serviço).
 */
export function describePosition(
  person: {
    live: LiveFix | null;
    latitude: number | null;
    longitude: number | null;
    /** Horário da última marcação. */
    since: number | null;
  },
  now: number
): PositionDescription | null {
  if (person.latitude === null || person.longitude === null) return null;
  if (person.live) {
    const age = liveLocationAge(person.live.capturedAt, now);
    const elapsed = formatLocationAge(person.live.capturedAt, now);
    return {
      source: "live",
      age,
      label: age === "stale" ? `Posição antiga, ${elapsed}` : `Posição ${elapsed}`,
      accuracy: accuracyLabel(person.live.accuracyMeters),
    };
  }
  return {
    source: "punch",
    label: person.since === null ? "Última marcação" : `Última marcação às ${formatTime(person.since)}`,
  };
}

/** A descrição numa linha só: "Posição há 3 min · precisão de 12 m". */
export function positionLine(description: PositionDescription): string {
  return description.source === "live" && description.accuracy
    ? `${description.label} · ${description.accuracy}`
    : description.label;
}

const noticeDateFormatter = new Intl.DateTimeFormat("pt-BR", {
  timeZone: BRT_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** Em que pé está a ciência de quem tem a localização em serviço ligada. */
export function noticeStateLabel(locationNoticeAt: number | null): string {
  return locationNoticeAt === null
    ? "Aguardando ciência no app"
    : `Ciente em ${noticeDateFormatter.format(new Date(locationNoticeAt))}`;
}
