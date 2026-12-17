/**
 * Painel do RH (API do componente): presença do dia, "agora", homem-dia do
 * mês, integridade e a foto de uma marcação. As obras com cerca e os nomes
 * atuais das obras vêm do app.
 */

import { v } from "convex/values";
import { query } from "./_generated/server";
import type { GeofencedProject } from "./model/timeClockDb";
import { getTimeClockMonthIntegrity, verifyPunchChain as checkPunchChain } from "./model/timeClockIntegrity";
import {
  getTimeClockDay,
  getTimeClockLiveStatus,
  getTimeClockMonthStats,
  punchPhotoStorageId,
  readPersonNow,
} from "./model/timeClockPresence";
import {
  timeClockChainCheckValidator,
  timeClockDayValidator,
  timeClockLiveStatusValidator,
  timeClockMonthIntegrityValidator,
  timeClockMonthStatsValidator,
} from "./model/timeClockValidators";
import { worksiteValidator } from "./model/timeClockPunchValidators";

function geofenced(
  worksites: Array<{ projectId: string; name: string; latitude: number; longitude: number; radiusMeters: number }>
): GeofencedProject[] {
  return worksites.map(({ projectId, ...rest }) => ({ _id: projectId, ...rest }));
}

/** Presença de um dia: quem marcou, as marcações e as obras. */
export const getDay = query({
  args: { date: v.string(), today: v.optional(v.string()), worksites: v.array(worksiteValidator) },
  returns: timeClockDayValidator,
  handler: async (ctx, args) =>
    await getTimeClockDay(ctx, { date: args.date, today: args.today, worksites: geofenced(args.worksites) }),
});

/** "Agora": onde está cada pessoa e quem está em cada obra. */
export const getLiveStatus = query({
  args: { date: v.string(), worksites: v.array(worksiteValidator) },
  returns: timeClockLiveStatusValidator,
  handler: async (ctx, args) =>
    await getTimeClockLiveStatus(ctx, { date: args.date, worksites: geofenced(args.worksites) }),
});

/** Homem-dia do mês, por pessoa e por obra (`projectNames`: nomes atuais das obras). */
export const getMonthStats = query({
  args: {
    year: v.number(),
    month: v.number(),
    projectNames: v.array(v.object({ projectId: v.string(), name: v.string() })),
  },
  returns: timeClockMonthStatsValidator,
  handler: async (ctx, args) => await getTimeClockMonthStats(ctx, args),
});

/** Selo do mês, horários informados e sinais de ponto britânico. */
export const getMonthIntegrity = query({
  args: { year: v.number(), month: v.number() },
  returns: timeClockMonthIntegrityValidator,
  handler: async (ctx, args) => await getTimeClockMonthIntegrity(ctx, args),
});

/** Confere um lote da cadeia de hashes a partir de `fromNsr`. */
export const verifyPunchChain = query({
  args: { fromNsr: v.number(), limit: v.optional(v.number()) },
  returns: timeClockChainCheckValidator,
  handler: async (ctx, args) => await checkPunchChain(ctx, args),
});

/** A foto de uma marcação (id no armazenamento do app); `null` sem foto. */
export const punchPhoto = query({
  args: { punchId: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => await punchPhotoStorageId(ctx, args.punchId),
});

/**
 * A situação da pessoa agora (leitura do dia, com o dia em andamento) e o
 * minuto da marcação que abriu o trecho atual: o app decide com isso se a
 * localização em serviço pode abrir.
 */
export const personNow = query({
  args: { userId: v.string(), date: v.string() },
  returns: v.object({
    status: v.union(
      v.literal("absent"),
      v.literal("on_site"),
      v.literal("lunch"),
      v.literal("away"),
      v.literal("left")
    ),
    lastMinute: v.union(v.number(), v.null()),
  }),
  handler: async (ctx, args) => await readPersonNow(ctx, args.userId, args.date),
});
