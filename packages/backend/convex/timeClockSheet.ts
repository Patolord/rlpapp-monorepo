/**
 * Ponto: espelho de ponto do mês (Portaria MTP 671/2021, art. 84). O RH vê o
 * de qualquer pessoa (`rh.ponto.read`); cada pessoa vê só o seu. O espelho é
 * montado pelo componente REP-P e completado com a folha
 * (`model/hr/timeClockSheet.ts`); o PDF é montado e assinado em PAdES
 * por `timeClockSigning.ts`.
 */

import { toBrtDateKey } from "@upcraft/ponto/brt";
import { timeSheetViewValidator } from "@upcraft/ponto/returns";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import { internalQuery } from "./_generated/server";
import {
  authedAction,
  authedQuery,
  pontoMutation,
  pontoQuery,
  requirePermission,
  requireUser,
} from "./lib/rbac";
import { actorOf, mutatePonto } from "./model/hr/ponto";
import { readTimeSheet, type TimeSheetView } from "./model/hr/timeClockSheet";

const monthArgs = {
  year: v.number(),
  month: v.number(),
  today: v.string(),
};

/** Espelho de uma pessoa no mês (RH). */
export const getSheet = pontoQuery({
  args: { userId: v.string(), ...monthArgs },
  returns: timeSheetViewValidator,
  handler: async (ctx, args) => await readTimeSheet(ctx, args),
});

/** Espelho do usuário autenticado no mês (só os próprios dados). */
export const mySheet = authedQuery({
  args: monthArgs,
  returns: timeSheetViewValidator,
  handler: async (ctx, args) => await readTimeSheet(ctx, { ...args, userId: ctx.user._id }),
});

/** Admissão ("YYYY-MM-DD") e cargo da pessoa no espelho; `null` limpa o campo. */
export const setPersonDetails = pontoMutation({
  args: {
    userId: v.string(),
    admissionDate: v.union(v.string(), v.null()),
    jobTitle: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) =>
    await mutatePonto(ctx, components.ponto.sheet.setPersonDetails, { actor: actorOf(ctx.user), ...args }, { person: args.userId, actor: ctx.user }),
});

/**
 * Espelho para o PDF: o próprio, ou o de outra pessoa com `rh.ponto.read`,
 * sob a identidade de quem chamou `sheetPdf`.
 */
export const readForPdf = internalQuery({
  args: { userId: v.optional(v.string()), ...monthArgs },
  returns: timeSheetViewValidator,
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const userId = args.userId ?? user._id;
    if (userId !== user._id) requirePermission(user, "rh.ponto.read");
    return await readTimeSheet(ctx, { ...args, userId });
  },
});

/**
 * PDF do espelho do mês, assinado em PAdES com o certificado do REP-P quando
 * configurado (`timeClockSigning.timeSheetPdf`; sem ele, sai sem
 * assinatura e com `warning`). Sem `userId`, o do próprio usuário; com ele, o
 * de outra pessoa (exige `rh.ponto.read`). A data de emissão é a hora do pedido.
 */
export const sheetPdf = authedAction({
  args: { userId: v.optional(v.string()), year: v.number(), month: v.number() },
  returns: v.object({
    fileName: v.string(),
    bytes: v.bytes(),
    signed: v.boolean(),
    warning: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args): Promise<{ fileName: string; bytes: ArrayBuffer; signed: boolean; warning: string | null }> => {
    const view: TimeSheetView = await ctx.runQuery(internal.timeClockSheet.readForPdf, {
      ...args,
      today: toBrtDateKey(Date.now()),
    });
    return await ctx.runAction(internal.timeClockSigning.timeSheetPdf, { view });
  },
});
