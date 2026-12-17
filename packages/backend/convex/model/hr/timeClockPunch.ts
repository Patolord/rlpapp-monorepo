/**
 * Ponto: a marcação pelo app (`convex/timeClockPunch.ts`). O componente REP-P
 * registra (NSR, hash, ARP); o app confere quem marca, a foto (que fica no
 * armazenamento dele), as obras com cerca, e devolve as fotos como endereço.
 */

import { isPunchPhotoType } from "@upcraft/ponto/punch";
import { punchContextValidator, punchRowValidator } from "@upcraft/ponto/returns";
import {
  timeClockDeclarableRole,
  timeClockOfflineClockEvidence,
  timeClockPunchKind,
} from "@upcraft/ponto/validators";
import { v, type Infer, type ObjectType } from "convex/values";
import { components } from "../../_generated/api";
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { hasPermission } from "../../lib/rbac";
import { actorOf, geofencedWorksites, mutatePonto, photoUrl } from "./ponto";
import { clearTimeClockReminders } from "./timeClockReminders";

type Ctx = QueryCtx | MutationCtx;

/** Uma marcação nas telas do app: a foto vai como endereço. */
export const appPunchValidator = punchRowValidator
  .omit("photoStorageId")
  .extend({ photoUrl: v.union(v.string(), v.null()) });

export const appPunchContextValidator = punchContextValidator.omit("punches").extend({
  punches: v.array(appPunchValidator),
});

type PunchRow = Infer<typeof punchRowValidator>;

async function withPhotoUrls(ctx: Ctx, rows: PunchRow[]) {
  const result = [];
  for (const { photoStorageId, ...row } of rows) {
    result.push({ ...row, photoUrl: await photoUrl(ctx, photoStorageId) });
  }
  return result;
}

/** Tudo que a tela de marcação precisa (se a pessoa bate ponto vem da permissão). */
export async function getPunchContext(ctx: QueryCtx, user: Doc<"users">, date: string) {
  const context = await ctx.runQuery(components.ponto.punches.getContext, {
    user: actorOf(user),
    date,
    allowed: hasPermission(user, "ponto.registrar"),
    worksites: await geofencedWorksites(ctx),
  });
  return { ...context, punches: await withPhotoUrls(ctx, context.punches) };
}

/** Histórico das marcações da pessoa no período. */
export async function listMyPunches(
  ctx: QueryCtx,
  user: Doc<"users">,
  input: { from: string; to: string; today?: string }
) {
  const rows = await ctx.runQuery(components.ponto.punches.myPunches, { user: actorOf(user), ...input });
  return await withPhotoUrls(ctx, rows);
}

/** Argumentos de `timeClockPunch.register` (os do app de ponto, inclusive os antigos). */
export const registerPunchArgs = {
  clientPunchId: v.string(),
  /** Relógio do aparelho no toque em "Registrar ponto". */
  capturedAt: v.number(),
  latitude: v.optional(v.number()),
  longitude: v.optional(v.number()),
  accuracyMeters: v.optional(v.number()),
  photoStorageId: v.optional(v.id("_storage")),
  /** Quando a foto foi tirada (expira em 5 min). */
  photoCapturedAt: v.optional(v.number()),
  /** Marcação feita sem internet e enviada depois. */
  offline: v.optional(v.boolean()),
  deviceModel: v.optional(v.string()),
  appVersion: v.optional(v.string()),
  /** O que a pessoa respondeu quando o app perguntou (ex.: "saio e volto"). */
  declaredRole: v.optional(timeClockDeclarableRole),
  /** Horários esquecidos informados junto (minutos desde 00:00, Brasília). */
  missed: v.optional(v.array(v.object({ role: timeClockPunchKind, minute: v.number() }))),
  /** Justificativa dos horários esquecidos; sem ela, eles ficam de fora. */
  missedReason: v.optional(v.string()),
  /**
   * Só sem internet: referência para conferir o relógio do aparelho (as
   * versões antigas do app não mandam e a marcação fica "não conferida").
   */
  clockEvidence: v.optional(timeClockOfflineClockEvidence),
};

/**
 * Registra uma marcação pelo componente. A foto que não existe ou não é
 * JPEG/PNG/WebP (ex.: SVG) fica de fora, como se não tivesse vindo; sem tipo,
 * a rota de entrega confere o arquivo e não o serve.
 */
export async function registerPunch(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: ObjectType<typeof registerPunchArgs>
) {
  const { photoStorageId, ...input } = args;
  let photo: { storageId: string; uploadedAt: number } | undefined;
  if (photoStorageId) {
    const file = await ctx.db.system.get("_storage", photoStorageId);
    if (file && (!file.contentType || isPunchPhotoType(file.contentType))) {
      photo = { storageId: photoStorageId, uploadedAt: file._creationTime };
    }
  }
  const receipt = await mutatePonto(ctx, components.ponto.punches.register, {
    ...input,
    user: actorOf(user),
    photo,
    worksites: await geofencedWorksites(ctx),
  });
  // A pessoa marcou: os lembretes ainda não lidos saem do sino.
  await clearTimeClockReminders(ctx, user._id);
  return receipt;
}
