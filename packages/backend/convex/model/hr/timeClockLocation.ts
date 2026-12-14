/**
 * Ponto (RH): localização em serviço. O app de quem tem `ponto.localizacao`
 * compartilha a última posição enquanto a pessoa trabalha, para o mapa da
 * equipe. Usado por `convex/timeClockLocation.ts`.
 *
 * O que mantém o recurso dentro da LGPD e da CLT é decidido aqui, no
 * servidor, e não depende de o app se comportar:
 * - só abre com a pessoa em serviço (leitura do dia) e com a ciência do aviso;
 * - guarda uma linha por pessoa, sobrescrita a cada envio (sem trajeto);
 * - a linha some na saída, no almoço (`recomputeDaySummary`) e no prazo.
 */

import {
  LIVE_LOCATION_NOTICE_VERSION,
  liveLocationDeadline,
  sharesLocationWhen,
  startOfBrtDay,
  type LiveLocationOffReason,
} from "@rlpapp/shared/rh/liveLocation";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { ruleViolation } from "../../lib/domainErrors";
import { hasPermission } from "../../lib/rbac";
import { toBrtDateKey } from "./timeClock";
import { loadUserDay } from "./timeClockDay";
import { clearLiveLocation, listUserDayPunches } from "./timeClockDb";

type Ctx = QueryCtx | MutationCtx;

/** Folga para o relógio do aparelho adiantado. */
const DEVICE_CLOCK_AHEAD_MS = 2 * 60 * 1000;
/** Teto de leitura do mapa (bem acima do tamanho da equipe). */
const MAX_LIVE_LOCATIONS = 1000;

export type MyLocationSharing = {
  /** O RH ligou o compartilhamento para esta pessoa. */
  enabled: boolean;
  noticeVersion: number;
  /** Quando a pessoa deu ciência da versão atual do aviso. */
  acknowledgedAt: number | null;
  /** Compartilhamento aberto agora. */
  sharing: { startedAt: number; expiresAt: number; lastCapturedAt: number | null } | null;
};

export type StartLocationSharingResult =
  | { status: "sharing"; startedAt: number; expiresAt: number }
  | { status: "off"; reason: LiveLocationOffReason };

export type LiveLocationPing = {
  tokenHash: string;
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  /** Relógio do aparelho na leitura da posição. */
  capturedAt: number;
  /** Relógio do aparelho no envio: com ele, a hora errada do aparelho não conta. */
  sentAt?: number;
};

/** `ended`: o compartilhamento acabou e o app deve parar de enviar. */
export type LiveLocationPingResult = "ok" | "ended" | "invalid";

export type TeamLiveLocation = {
  userId: Id<"users">;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  capturedAt: number;
  startedAt: number;
};

/** A pessoa bate ponto e o RH ligou o compartilhamento para ela. */
export function sharesLocation(user: Doc<"users">): boolean {
  return (
    user.isActive &&
    hasPermission(user, "ponto.registrar") &&
    hasPermission(user, "ponto.localizacao")
  );
}

async function findNotice(ctx: Ctx, userId: Id<"users">) {
  return await ctx.db
    .query("clockLocationNotices")
    .withIndex("by_user_and_version", (q) =>
      q.eq("userId", userId).eq("version", LIVE_LOCATION_NOTICE_VERSION)
    )
    .first();
}

async function findLiveLocation(ctx: Ctx, userId: Id<"users">) {
  return await ctx.db
    .query("clockLiveLocations")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
}

/** Quando cada pessoa deu ciência da versão atual do aviso. */
export async function listNoticeTimes(
  ctx: Ctx,
  userIds: Id<"users">[]
): Promise<Map<Id<"users">, number>> {
  const times = new Map<Id<"users">, number>();
  for (const userId of userIds) {
    const notice = await findNotice(ctx, userId);
    if (notice) times.set(userId, notice.acknowledgedAt);
  }
  return times;
}

// ---------------------------------------------------------------------------
// App: a própria pessoa
// ---------------------------------------------------------------------------

export async function getMyLocationSharing(
  ctx: QueryCtx,
  user: Doc<"users">
): Promise<MyLocationSharing> {
  const [notice, live] = await Promise.all([
    findNotice(ctx, user._id),
    findLiveLocation(ctx, user._id),
  ]);
  return {
    enabled: sharesLocation(user),
    noticeVersion: LIVE_LOCATION_NOTICE_VERSION,
    acknowledgedAt: notice?.acknowledgedAt ?? null,
    sharing: live
      ? {
          startedAt: live.startedAt,
          expiresAt: live.expiresAt,
          lastCapturedAt: live.capturedAt ?? null,
        }
      : null,
  };
}

/**
 * Registra que a pessoa leu o aviso no app. Vale por versão do aviso e nunca
 * é apagado; repetir não cria outra linha.
 */
export async function acknowledgeLocationNotice(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: { version: number; deviceModel?: string; appVersion?: string }
): Promise<void> {
  if (!sharesLocation(user)) {
    throw ruleViolation("O compartilhamento de localização não está ligado para o seu usuário");
  }
  if (input.version !== LIVE_LOCATION_NOTICE_VERSION) {
    throw ruleViolation("O aviso mudou. Atualize o app para ler a versão atual");
  }
  if (await findNotice(ctx, user._id)) return;
  const noticeId = await ctx.db.insert("clockLocationNotices", {
    userId: user._id,
    personName: user.name,
    version: input.version,
    acknowledgedAt: Date.now(),
    deviceModel: input.deviceModel?.trim().slice(0, 120) || undefined,
    appVersion: input.appVersion?.trim().slice(0, 40) || undefined,
  });
  await logAudit(ctx, user, {
    action: "create",
    tableName: "clockLocationNotices",
    recordId: noticeId,
    entityLabel: user.name,
    details: `Ciência do aviso de localização em serviço (versão ${input.version})`,
  });
}

/**
 * Abre o compartilhamento da pessoa, se ela estiver em serviço agora. O prazo
 * conta da marcação que abriu o trecho de trabalho, não do pedido: abrir de
 * novo não estica o tempo. Devolve o motivo quando não abre (não é erro).
 */
export async function startLocationSharing(
  ctx: MutationCtx,
  user: Doc<"users">,
  tokenHash: string
): Promise<{ result: StartLocationSharingResult; locationId: Id<"clockLiveLocations"> | null }> {
  const off = async (reason: LiveLocationOffReason) => {
    await clearLiveLocation(ctx, user._id);
    return { result: { status: "off" as const, reason }, locationId: null };
  };
  if (!sharesLocation(user)) return await off("not_enabled");
  if (!(await findNotice(ctx, user._id))) return await off("notice_pending");

  const now = Date.now();
  const date = toBrtDateKey(now);
  const punches = await listUserDayPunches(ctx, user._id, date);
  const { day } = await loadUserDay(ctx, { userId: user._id, date, open: true, punches });
  if (!day.last || !sharesLocationWhen(day.status)) return await off("not_in_service");

  const openedAt = startOfBrtDay(now) + day.last.minute * 60_000;
  const expiresAt = liveLocationDeadline(openedAt);
  if (expiresAt <= now) return await off("limit_reached");

  await clearLiveLocation(ctx, user._id);
  const locationId = await ctx.db.insert("clockLiveLocations", {
    userId: user._id,
    date,
    tokenHash,
    startedAt: now,
    expiresAt,
  });
  return { result: { status: "sharing", startedAt: now, expiresAt }, locationId };
}

/** A pessoa (ou o app, ao sair da conta) encerra o próprio compartilhamento. */
export async function stopLocationSharing(ctx: MutationCtx, user: Doc<"users">): Promise<void> {
  await clearLiveLocation(ctx, user._id);
}

// ---------------------------------------------------------------------------
// Envios do app em segundo plano
// ---------------------------------------------------------------------------

function isCoordinate(latitude: number, longitude: number): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  );
}

/**
 * Grava a posição enviada pelo app, por cima da anterior. Quem responde pelo
 * envio é o token do compartilhamento; passado o prazo, ou se a pessoa perdeu
 * a permissão, a linha é apagada e o app recebe `ended`.
 */
export async function recordLocationPing(
  ctx: MutationCtx,
  ping: LiveLocationPing
): Promise<LiveLocationPingResult> {
  const live = await ctx.db
    .query("clockLiveLocations")
    .withIndex("by_token_hash", (q) => q.eq("tokenHash", ping.tokenHash))
    .first();
  if (!live) return "ended";
  const now = Date.now();
  const user = await ctx.db.get("users", live.userId);
  if (now >= live.expiresAt || !user || !sharesLocation(user)) {
    await ctx.db.delete("clockLiveLocations", live._id);
    return "ended";
  }
  if (!isCoordinate(ping.latitude, ping.longitude) || !Number.isFinite(ping.capturedAt)) {
    return "invalid";
  }
  // Com `sentAt` (a hora do envio no relógio do aparelho), o que vale é a
  // idade da leitura, contada para trás a partir da chegada: um aparelho com a
  // hora errada não some do mapa nem aparece com a posição "antiga".
  const capturedAt =
    ping.sentAt !== undefined && Number.isFinite(ping.sentAt)
      ? now - Math.max(0, ping.sentAt - ping.capturedAt)
      : Math.min(ping.capturedAt, now + DEVICE_CLOCK_AHEAD_MS);
  // Posição lida antes de o compartilhamento abrir (fila do aparelho) ou mais
  // antiga que a guardada: não entra.
  if (capturedAt < live.startedAt - DEVICE_CLOCK_AHEAD_MS) return "ok";
  if (live.capturedAt !== undefined && capturedAt <= live.capturedAt) return "ok";
  const accuracy = ping.accuracyMeters;
  await ctx.db.patch("clockLiveLocations", live._id, {
    latitude: ping.latitude,
    longitude: ping.longitude,
    accuracyMeters:
      accuracy !== undefined && Number.isFinite(accuracy) && accuracy >= 0
        ? Math.round(accuracy)
        : undefined,
    capturedAt,
    receivedAt: now,
  });
  return "ok";
}

/** Apaga o compartilhamento que chegou ao prazo (agendado na abertura). */
export async function expireLiveLocation(
  ctx: MutationCtx,
  locationId: Id<"clockLiveLocations">
): Promise<void> {
  const live = await ctx.db.get("clockLiveLocations", locationId);
  if (live && Date.now() >= live.expiresAt) {
    await ctx.db.delete("clockLiveLocations", live._id);
  }
}

// ---------------------------------------------------------------------------
// Painel: mapa da equipe
// ---------------------------------------------------------------------------

/** Última posição de quem está em serviço e já enviou alguma. */
export async function listTeamLiveLocations(ctx: QueryCtx): Promise<TeamLiveLocation[]> {
  const rows = await ctx.db.query("clockLiveLocations").take(MAX_LIVE_LOCATIONS);
  const locations: TeamLiveLocation[] = [];
  for (const row of rows) {
    if (row.latitude === undefined || row.longitude === undefined) continue;
    if (row.capturedAt === undefined) continue;
    locations.push({
      userId: row.userId,
      latitude: row.latitude,
      longitude: row.longitude,
      accuracyMeters: row.accuracyMeters ?? null,
      capturedAt: row.capturedAt,
      startedAt: row.startedAt,
    });
  }
  return locations;
}
