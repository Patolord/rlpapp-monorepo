/**
 * Relógio do REP-P × Hora Legal Brasileira (Portaria 671, Anexo IX, item 2).
 * O cron "ponto: conferir hora legal" chama `check` de hora em hora; a leitura
 * das fontes, a gravação e a situação ficam no componente REP-P
 * (`@upcraft/ponto`, `horaLegal.ts`).
 */

import { serverTimeStatusValidator } from "@upcraft/ponto/returns";
import { v } from "convex/values";
import { components } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { pontoQuery } from "./lib/rbac";

/** Lê a Hora Legal e grava a diferença do relógio do servidor. */
export const check = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => await ctx.runAction(components.ponto.horaLegal.check, {}),
});

/** Situação do relógio do REP-P para o painel do ponto (aviso ao RH). */
export const status = pontoQuery({
  args: {},
  returns: serverTimeStatusValidator,
  handler: async (ctx) => await ctx.runQuery(components.ponto.horaLegal.status, {}),
});
