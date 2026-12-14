/**
 * Ponto: localização em serviço. O app de quem tem `ponto.localizacao`
 * compartilha a última posição enquanto a pessoa trabalha (da entrada à
 * saída, fora o almoço), e quem tem `rh.ponto.localizacao` vê a equipe no
 * mapa. A regra fica em `model/hr/timeClockLocation.ts`; quem liga o recurso
 * para cada pessoa é o RH, em `timeClock.setSharesLocation`.
 *
 * Os envios em segundo plano não passam por aqui: chegam em
 * `POST /time-clock/location` (`gateway/liveLocation.ts`) com o token que
 * `start` devolve, porque o app não tem a sessão do Clerk fora da tela.
 */

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { generateAgentToken, hashAgentToken } from "./lib/agentTokens";
import {
  authedMutation,
  authedQuery,
  localizacaoEquipeQuery,
  permissionAction,
  registrarPontoMutation,
  requirePermission,
  requireUser,
} from "./lib/rbac";
import {
  type StartLocationSharingResult,
  acknowledgeLocationNotice,
  expireLiveLocation,
  getMyLocationSharing,
  listTeamLiveLocations,
  recordLocationPing,
  startLocationSharing,
  stopLocationSharing,
} from "./model/hr/timeClockLocation";

const offReason = v.union(
  v.literal("not_enabled"),
  v.literal("notice_pending"),
  v.literal("not_in_service"),
  v.literal("limit_reached")
);

const startResult = v.union(
  v.object({ status: v.literal("sharing"), startedAt: v.number(), expiresAt: v.number() }),
  v.object({ status: v.literal("off"), reason: offReason })
);

// ---------------------------------------------------------------------------
// App: a própria pessoa
// ---------------------------------------------------------------------------

/** O que a tela de ponto mostra: se a pessoa compartilha, a ciência e o compartilhamento aberto. */
export const getMine = authedQuery({
  args: {},
  returns: v.object({
    enabled: v.boolean(),
    noticeVersion: v.number(),
    acknowledgedAt: v.union(v.number(), v.null()),
    sharing: v.union(
      v.object({
        startedAt: v.number(),
        expiresAt: v.number(),
        lastCapturedAt: v.union(v.number(), v.null()),
      }),
      v.null()
    ),
  }),
  handler: async (ctx) => await getMyLocationSharing(ctx, ctx.user),
});

/** A pessoa leu o aviso de localização em serviço (uma vez por versão). */
export const acknowledgeNotice = registrarPontoMutation({
  args: {
    version: v.number(),
    deviceModel: v.optional(v.string()),
    appVersion: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await acknowledgeLocationNotice(ctx, ctx.user, args);
    return null;
  },
});

/**
 * Abre o compartilhamento, se a pessoa estiver em serviço. Devolve o token
 * dos envios (só aqui; o servidor guarda o hash) ou o motivo de não abrir.
 */
export const start = permissionAction("ponto.registrar", { writes: true })({
  args: {},
  returns: v.union(
    v.object({
      status: v.literal("sharing"),
      token: v.string(),
      startedAt: v.number(),
      expiresAt: v.number(),
    }),
    v.object({ status: v.literal("off"), reason: offReason })
  ),
  handler: async (
    ctx
  ): Promise<
    | { status: "sharing"; token: string; startedAt: number; expiresAt: number }
    | Extract<StartLocationSharingResult, { status: "off" }>
  > => {
    const { token } = generateAgentToken();
    const result: StartLocationSharingResult = await ctx.runMutation(
      internal.timeClockLocation.open,
      { tokenHash: await hashAgentToken(token) }
    );
    return result.status === "sharing" ? { ...result, token } : result;
  },
});

export const open = internalMutation({
  args: { tokenHash: v.string() },
  returns: startResult,
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    requirePermission(user, "ponto.registrar");
    const { result, locationId } = await startLocationSharing(ctx, user, args.tokenHash);
    if (result.status === "sharing" && locationId) {
      await ctx.scheduler.runAt(result.expiresAt, internal.timeClockLocation.expire, {
        locationId,
      });
    }
    return result;
  },
});

/** Encerra o próprio compartilhamento (saída da conta, permissão negada no aparelho). */
export const stop = authedMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await stopLocationSharing(ctx, ctx.user);
    return null;
  },
});

// ---------------------------------------------------------------------------
// Envios em segundo plano e prazo
// ---------------------------------------------------------------------------

export const recordPing = internalMutation({
  args: {
    tokenHash: v.string(),
    latitude: v.number(),
    longitude: v.number(),
    accuracyMeters: v.optional(v.number()),
    capturedAt: v.number(),
    sentAt: v.optional(v.number()),
  },
  returns: v.union(v.literal("ok"), v.literal("ended"), v.literal("invalid")),
  handler: async (ctx, args) => await recordLocationPing(ctx, args),
});

export const expire = internalMutation({
  args: { locationId: v.id("clockLiveLocations") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await expireLiveLocation(ctx, args.locationId);
    return null;
  },
});

// ---------------------------------------------------------------------------
// Painel: mapa da equipe
// ---------------------------------------------------------------------------

/** Última posição de quem está em serviço e compartilha a localização. */
export const listLive = localizacaoEquipeQuery({
  args: {},
  returns: v.array(
    v.object({
      userId: v.id("users"),
      latitude: v.number(),
      longitude: v.number(),
      accuracyMeters: v.union(v.number(), v.null()),
      capturedAt: v.number(),
      startedAt: v.number(),
    })
  ),
  handler: async (ctx) => await listTeamLiveLocations(ctx),
});
