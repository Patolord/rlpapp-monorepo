/**
 * Ponto: espelho de ponto do mês (Portaria MTP 671/2021, art. 84). O RH vê o
 * de qualquer pessoa (`rh.ponto.read`); cada pessoa vê só o seu. O PDF é
 * montado no servidor (`sheetPdf`) e assinado em PAdES sobre os mesmos bytes
 * (`timeClockSigning.ts`). A lógica fica em `model/hr/timeClockSheet.ts` e
 * `model/hr/timeClockSheetPdf.ts`; a montagem, em `@rlpapp/shared/rh/timeSheet`.
 */

import { timeSheetFileName } from "@rlpapp/shared/rh/timeSheet";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalQuery } from "./_generated/server";
import {
  authedAction,
  authedQuery,
  pontoMutation,
  pontoQuery,
  requirePermission,
  requireUser,
} from "./lib/rbac";
import { toBrtDateKey } from "./model/hr/timeClock";
import {
  readTimeSheet,
  setPersonDetails as savePersonDetails,
  timeSheetViewValidator,
  type TimeSheetView,
} from "./model/hr/timeClockSheet";
import { renderTimeSheetPdf } from "./model/hr/timeClockSheetPdf";

const monthArgs = {
  year: v.number(),
  month: v.number(),
  /** Data de hoje em Brasília ("YYYY-MM-DD"), no aparelho ou no navegador. */
  today: v.string(),
};

/** Espelho de uma pessoa no mês (RH). */
export const getSheet = pontoQuery({
  args: { userId: v.id("users"), ...monthArgs },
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
    userId: v.id("users"),
    admissionDate: v.union(v.string(), v.null()),
    jobTitle: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await savePersonDetails(ctx, ctx.user, args);
    return null;
  },
});

/**
 * Espelho para o PDF: o próprio, ou o de outra pessoa com `rh.ponto.read`,
 * sob a identidade de quem chamou `sheetPdf`.
 */
export const readForPdf = internalQuery({
  args: { userId: v.optional(v.id("users")), ...monthArgs },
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
 * configurado (`timeClockSigning.signTimeSheetPdf`; sem ele, sai sem
 * assinatura e com `warning`). Sem `userId`, o do próprio usuário; com ele, o
 * de outra pessoa (exige `rh.ponto.read`). A data de emissão é a hora do pedido.
 */
export const sheetPdf = authedAction({
  args: { userId: v.optional(v.id("users")), year: v.number(), month: v.number() },
  returns: v.object({
    fileName: v.string(),
    bytes: v.bytes(),
    signed: v.boolean(),
    warning: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) => {
    const issuedAt = Date.now();
    const view: TimeSheetView = await ctx.runQuery(internal.timeClockSheet.readForPdf, {
      ...args,
      today: toBrtDateKey(issuedAt),
    });
    const pdf = await renderTimeSheetPdf(view, { issuedAt });
    const signed: { bytes: ArrayBuffer; signed: boolean; warning: string | null } = await ctx.runAction(
      internal.timeClockSigning.signTimeSheetPdf,
      {
        bytes: pdf.slice().buffer,
      }
    );
    return {
      fileName: timeSheetFileName(view.worker.name, args.year, args.month),
      ...signed,
    };
  },
});
