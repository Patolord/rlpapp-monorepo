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
 * - `signTimeSheetPdf` (interna): assina o PDF do espelho (`timeClockSheet.sheetPdf`).
 *
 * O certificado só é lido em `model/hr/timeClockSigning.ts`, dentro desta
 * action Node. Sem ele os arquivos saem sem assinatura, com o aviso.
 */

import { afdFileName, buildAfd } from "@rlpapp/shared/rh/afd";
import { punchReceiptFileName, type PunchReceiptData } from "@rlpapp/shared/rh/punchReceipt";
import {
  aejFileName,
  buildAej,
  encodeLatin1,
  mergeAejChunks,
  resolveRepIdentity,
  splitPeriod,
  type AejChunk,
  type StoredRepIdentity,
} from "@rlpapp/shared/rh/repFiles";
import { detachedSignatureFileName } from "@rlpapp/shared/rh/repSignature";
import { formatTaxId } from "@rlpapp/shared/formatters";
import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction } from "./_generated/server";
import { ruleViolation } from "./lib/domainErrors";
import { authedAction, pontoReadAction } from "./lib/rbac";
import { renderPunchReceiptPdf } from "./model/hr/timeClockReceiptPdf";
// eslint-disable-next-line @convex-dev/import-wrong-runtime -- este arquivo também é "use node"
import { getSigningCertificateStatus, signFiscalFile, signingHolder, signPdf } from "./model/hr/timeClockSigning";
import {
  signatureOutcomeFields,
  signingCertificateStatusValidator,
} from "./model/hr/timeClockValidators";

/** Um valor `bytes` do Convex fica abaixo de 1 MiB: os arquivos voltam em pedaços. */
const CHUNK_BYTES = 512 * 1024;
const AEJ_CHUNK_DAYS = 7;

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer;
}

function chunked(bytes: Uint8Array): ArrayBuffer[] {
  const chunks: ArrayBuffer[] = [];
  for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
    chunks.push(toArrayBuffer(bytes.subarray(offset, offset + CHUNK_BYTES)));
  }
  return chunks.length > 0 ? chunks : [new ArrayBuffer(0)];
}

type ReceiptForPdf = {
  receipt: PunchReceiptData;
  developer: { name: string; document: string | null } | null;
};

const missingCpfValidator = v.array(v.object({ userId: v.id("users"), personName: v.string() }));

const signedFileFields = {
  fileName: v.string(),
  /** O arquivo, em pedaços na ordem (junte para gravar). */
  chunks: v.array(v.bytes()),
  /** Assinatura CAdES destacada (`.p7s`) dos bytes do arquivo; `null` sem certificado. */
  signature: v.union(v.bytes(), v.null()),
  signatureFileName: v.string(),
  ...signatureOutcomeFields,
};

/** Empregador e desenvolvedor dos arquivos, ou a recusa com o que falta. */
function fiscalIdentity(stored: StoredRepIdentity, kind: "afd" | "aej") {
  const identity = resolveRepIdentity(stored);
  const blocking = kind === "aej" ? [...identity.blocking, ...identity.aejBlocking] : identity.blocking;
  if (!identity.employer || !identity.developer || blocking.length > 0) {
    throw ruleViolation(blocking[0] ?? "Identificação do empregador incompleta");
  }
  return { employer: identity.employer, developer: identity.developer };
}

function signedFile(text: string, fileName: string) {
  const bytes = encodeLatin1(text);
  const now = Date.now();
  const { signature, signed, warning } = signFiscalFile(bytes, now);
  return {
    fileName,
    chunks: chunked(bytes),
    signature: signature ? toArrayBuffer(signature) : null,
    signatureFileName: detachedSignatureFileName(fileName),
    signed,
    warning,
  };
}

/**
 * PDF assinado do comprovante de uma marcação. A própria pessoa baixa só os
 * seus; com `rh.ponto.read`, o de qualquer marcação.
 */
export const receiptPdf = authedAction({
  args: { punchId: v.id("clockPunches") },
  returns: v.object({ fileName: v.string(), bytes: v.bytes(), ...signatureOutcomeFields }),
  handler: async (ctx, args): Promise<{ fileName: string; bytes: ArrayBuffer; signed: boolean; warning: string | null }> => {
    const data: ReceiptForPdf = await ctx.runQuery(internal.timeClockPunch.readReceiptForPdf, args);
    const { receipt, developer } = data;
    const now = Date.now();
    const holder = signingHolder(now);
    const signatureNote = holder
      ? `Assinado eletronicamente (PAdES) com o certificado ICP-Brasil de ${holder.name ?? "desenvolvedor"}${
          holder.document ? ` (${formatTaxId(holder.document) ?? holder.document})` : ""
        }.`
      : "Documento sem assinatura eletrônica: o certificado do desenvolvedor não está disponível.";
    const pdf = await renderPunchReceiptPdf({ receipt, developer, signatureNote, issuedAt: now });
    const signedPdf = await signPdf(
      pdf,
      { reason: "Comprovante de Registro de Ponto do Trabalhador (Portaria MTP 671/2021, art. 79)" },
      now
    );
    return {
      fileName: punchReceiptFileName(receipt),
      bytes: toArrayBuffer(signedPdf.bytes),
      signed: signedPdf.signed,
      warning: signedPdf.warning,
    };
  },
});

/**
 * AFD do período (registros "2" a "7" em ordem de NSR, cabeçalho, trailer e a
 * linha da assinatura em arquivo) com o `.p7s`. `withoutCpf` lista quem marcou
 * sem CPF cadastrado (o registro sai com zeros, não bloqueia).
 */
export const afdFile = pontoReadAction({
  args: { from: v.string(), to: v.string() },
  returns: v.object({ ...signedFileFields, recordCount: v.number(), withoutCpf: missingCpfValidator }),
  handler: async (ctx, args) => {
    const { employer, developer } = fiscalIdentity(
      await ctx.runQuery(api.timeClockFiles.getRepIdentity, {}),
      "afd"
    );
    const records: string[] = [];
    const withoutCpf = new Map<Id<"users">, { userId: Id<"users">; personName: string }>();
    let afterNsr = 0;
    for (;;) {
      const page = await ctx.runQuery(api.timeClockFiles.getAfdPage, { ...args, afterNsr });
      records.push(...page.records);
      for (const person of page.withoutCpf) withoutCpf.set(person.userId, person);
      afterNsr = page.lastNsr;
      if (page.done) break;
    }
    const text = buildAfd({ employer, developer, ...args, generatedAt: Date.now(), records });
    return {
      ...signedFile(text, afdFileName(employer)),
      recordCount: records.length,
      withoutCpf: [...withoutCpf.values()],
    };
  },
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
  handler: async (ctx, args) => {
    const { employer, developer } = fiscalIdentity(
      await ctx.runQuery(api.timeClockFiles.getRepIdentity, {}),
      "aej"
    );
    const chunks: AejChunk<Id<"users">>[] = [];
    for (const part of splitPeriod(args.from, args.to, AEJ_CHUNK_DAYS)) {
      chunks.push(await ctx.runQuery(api.timeClockFiles.getAejData, part));
    }
    const data = mergeAejChunks(chunks);
    if (data.missingCpf.length > 0) return { status: "missingCpf" as const, missingCpf: data.missingCpf };
    const text = buildAej({
      employer,
      developer,
      ...args,
      generatedAt: Date.now(),
      schedules: data.schedules,
      people: data.people.map((person) => ({ cpf: person.cpf ?? "", name: person.name, marks: person.marks })),
    });
    return {
      status: "ready" as const,
      ...signedFile(text, aejFileName(employer, args.from, args.to)),
      peopleCount: data.people.length,
    };
  },
});

/** O certificado de assinatura configurado no servidor (titular, validade), sem a chave. */
export const certificateStatus = pontoReadAction({
  args: {},
  returns: signingCertificateStatusValidator,
  handler: async () => getSigningCertificateStatus(Date.now()),
});

/** Assina o PDF do espelho de ponto (chamada por `timeClockSheet.sheetPdf`). */
export const signTimeSheetPdf = internalAction({
  args: { bytes: v.bytes() },
  returns: v.object({ bytes: v.bytes(), ...signatureOutcomeFields }),
  handler: async (_ctx, args) => {
    const signed = await signPdf(
      new Uint8Array(args.bytes),
      { reason: "Espelho de Ponto Eletrônico (Portaria MTP 671/2021, art. 84)" },
      Date.now()
    );
    return { bytes: toArrayBuffer(signed.bytes), signed: signed.signed, warning: signed.warning };
  },
});
