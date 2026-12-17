"use node";

/**
 * Ponto (REP-P): as saídas assinadas com o certificado ICP-Brasil da
 * desenvolvedora (Portaria MTP nº 671/2021, arts. 86 a 88).
 *
 * - `receiptPdf`: o comprovante de uma marcação em PDF assinado em PAdES
 *   (arts. 79, 80 e 88, § 1º): a própria pessoa baixa o seu, o RH qualquer um.
 * - `afdFile` e `aejFile`: o AFD e o AEJ do período montados aqui, no
 *   servidor, com o `.p7s` destacado (CAdES, art. 88, § 2º) dos bytes exatos
 *   que o navegador grava. Os arquivos voltam em pedaços (`chunks`) para caber
 *   nos limites de um valor do Convex.
 * - `certificateStatus`: o certificado configurado, para Configurações.
 * - `timeSheetPdf` (interna): o PDF assinado do espelho (`timeClockSheet.sheetPdf`).
 *
 * A montagem e a assinatura são da biblioteca `@upcraft/ponto/signing` (os
 * componentes Convex não rodam Node); os dados vêm do componente REP-P. O
 * certificado vem das variáveis `PONTO_SIGNING_PFX_*` do app e só é lido
 * dentro desta action Node. Sem ele os arquivos saem sem assinatura, com o aviso.
 */

import {
  signatureOutcomeFields,
  signingCertificateStatusValidator,
  timeSheetViewValidator,
} from "@upcraft/ponto/returns";
import { Ponto } from "@upcraft/ponto/client";
import {
  afdFile as buildAfdFile,
  aejFile as buildAejFile,
  certificateStatus as readCertificateStatus,
  receiptPdf as buildReceiptPdf,
  timeSheetPdf as buildTimeSheetPdf,
  type SignedPdf,
} from "@upcraft/ponto/signing";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import { env, internalAction } from "./_generated/server";
import { authedAction, pontoReadAction } from "./lib/rbac";

const missingCpfValidator = v.array(v.object({ userId: v.string(), personName: v.string() }));

const signedFileFields = {
  fileName: v.string(),
  /** O arquivo, em pedaços na ordem (junte para gravar). */
  chunks: v.array(v.bytes()),
  /** Assinatura CAdES destacada (`.p7s`) dos bytes do arquivo; `null` sem certificado. */
  signature: v.union(v.bytes(), v.null()),
  signatureFileName: v.string(),
  ...signatureOutcomeFields,
};

const signedPdfValidator = v.object({ fileName: v.string(), bytes: v.bytes(), ...signatureOutcomeFields });

const reader = new Ponto(components.ponto);

/**
 * PDF assinado do comprovante de uma marcação. A própria pessoa baixa só os
 * seus; com `rh.ponto.read`, o de qualquer marcação.
 */
export const receiptPdf = authedAction({
  args: { punchId: v.string() },
  returns: signedPdfValidator,
  handler: async (ctx, args): Promise<SignedPdf> =>
    await buildReceiptPdf(await ctx.runQuery(internal.timeClockPunch.readReceiptForPdf, args), env),
});

/**
 * AFD do período (registros "2" a "7" em ordem de NSR, cabeçalho, trailer e a
 * linha da assinatura em arquivo) com o `.p7s`. `withoutCpf` lista quem marcou
 * sem CPF cadastrado (o registro sai com zeros, não bloqueia).
 */
export const afdFile = pontoReadAction({
  args: { from: v.string(), to: v.string() },
  returns: v.object({ ...signedFileFields, recordCount: v.number(), withoutCpf: missingCpfValidator }),
  handler: async (ctx, args) => await buildAfdFile(reader.filesReader(ctx), args, env),
});

/**
 * AEJ do período (até 62 dias, lido por semana) com o `.p7s`. Sem CPF de
 * alguém com marcação, devolve só a lista (`missingCpf`) e nenhum arquivo.
 */
export const aejFile = pontoReadAction({
  args: { from: v.string(), to: v.string() },
  returns: v.union(
    v.object({ status: v.literal("missingCpf"), missingCpf: missingCpfValidator }),
    v.object({ status: v.literal("ready"), ...signedFileFields, peopleCount: v.number() })
  ),
  handler: async (ctx, args) => await buildAejFile(reader.filesReader(ctx), args, env),
});

/** O certificado de assinatura configurado no servidor (titular, validade), sem a chave. */
export const certificateStatus = pontoReadAction({
  args: {},
  returns: signingCertificateStatusValidator,
  handler: async () => readCertificateStatus(env),
});

/** PDF assinado do espelho de ponto (chamada por `timeClockSheet.sheetPdf`). */
export const timeSheetPdf = internalAction({
  args: { view: timeSheetViewValidator },
  returns: signedPdfValidator,
  handler: async (_ctx, args) => await buildTimeSheetPdf(args.view, env),
});
