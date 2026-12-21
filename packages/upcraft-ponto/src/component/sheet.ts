/**
 * Espelho de ponto do mês (Portaria MTP 671/2021, art. 84; API do
 * componente). O app decide quem vê o espelho de quem; o PDF assinado sai de
 * `signing.timeSheetPdf`.
 */

import { v } from "convex/values";
import { query } from "./_generated/server";
import { actorValidator } from "./lib/effects";
import { pontoMutation } from "./lib/functions";
import {
  readTimeSheet,
  setPersonDetails as savePersonDetails,
  timeSheetViewValidator,
} from "./model/timeClockSheet";

/** Espelho de uma pessoa no mês. `today`: data de hoje em Brasília. */
export const get = query({
  args: { userId: v.string(), year: v.number(), month: v.number(), today: v.string() },
  returns: timeSheetViewValidator,
  handler: async (ctx, args) => await readTimeSheet(ctx, args),
});

/** Admissão ("YYYY-MM-DD") e cargo da pessoa no espelho; `null` limpa o campo. */
export const setPersonDetails = pontoMutation({
  args: {
    actor: actorValidator,
    userId: v.string(),
    admissionDate: v.union(v.string(), v.null()),
    jobTitle: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { actor, ...input }) => {
    await savePersonDetails(ctx, actor, input);
    return null;
  },
});
