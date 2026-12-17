/**
 * REP-P: as saídas assinadas com o certificado ICP-Brasil da desenvolvedora
 * (Portaria MTP nº 671/2021, arts. 86 a 88).
 *
 * - `receiptPdf`: o comprovante de uma marcação em PDF assinado em PAdES
 *   (arts. 79, 80 e 88, § 1º).
 * - `afdFile` e `aejFile`: o AFD e o AEJ do período com o `.p7s` destacado
 *   (CAdES, art. 88, § 2º) dos bytes exatos do arquivo, em pedaços
 *   (`chunks`) para caber nos limites de um valor do Convex.
 * - `certificateStatus`: o certificado configurado (sem a chave).
 * - `timeSheetPdf`: o PDF do espelho de ponto, assinado em PAdES.
 *
 * Os componentes Convex não rodam Node, e a assinatura precisa do
 * `node:crypto`: estas funções rodam numa action Node do app, que lê os dados
 * do componente (`reader`) e passa as variáveis do certificado (`env`,
 * `process.env` por padrão). Quem pode baixar o quê o app decide antes.
 */

import { afdFileName, buildAfd } from "../logic/afd";
import { punchReceiptFileName, type PunchReceiptData } from "../logic/punchReceipt";
import {
  aejFileName,
  buildAej,
  encodeLatin1,
  mergeAejChunks,
  resolveRepIdentity,
  splitPeriod,
  type AejChunk,
  type StoredRepIdentity,
} from "../logic/repFiles";
import { detachedSignatureFileName, type SignatureOutcome, type SigningCertificateStatus } from "../logic/repSignature";
import { timeSheetFileName } from "../logic/timeSheet";
import { ruleViolation } from "../component/lib/errors";
import { formatTaxId } from "../component/lib/format";
import type { TimeSheetView } from "../component/model/timeClockSheet";
import {
  getSigningCertificateStatus,
  signFiscalFile,
  signingHolder,
  signPdf,
  type SigningEnv,
} from "./certificate";
import { renderPunchReceiptPdf } from "./receiptPdf";
import { renderTimeSheetPdf } from "./sheetPdf";

export type { SigningEnv };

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

export type MissingCpf = { userId: string; personName: string };

export type AfdPage = { records: string[]; lastNsr: number; done: boolean; withoutCpf: MissingCpf[] };

/** O que as funções leem do componente (`ctx.runQuery` das queries de `files`). */
export type FilesReader = {
  repIdentity: () => Promise<StoredRepIdentity>;
  afdPage: (args: { from: string; to: string; afterNsr: number }) => Promise<AfdPage>;
  aejData: (args: { from: string; to: string }) => Promise<AejChunk<string>>;
};

export type SignedFile = {
  fileName: string;
  chunks: ArrayBuffer[];
  signature: ArrayBuffer | null;
  signatureFileName: string;
} & SignatureOutcome;

export type SignedPdf = { fileName: string; bytes: ArrayBuffer } & SignatureOutcome;

/** Empregador e desenvolvedor dos arquivos, ou a recusa com o que falta. */
function fiscalIdentity(stored: StoredRepIdentity, kind: "afd" | "aej") {
  const identity = resolveRepIdentity(stored);
  const blocking = kind === "aej" ? [...identity.blocking, ...identity.aejBlocking] : identity.blocking;
  if (!identity.employer || !identity.developer || blocking.length > 0) {
    throw ruleViolation(blocking[0] ?? "Identificação do empregador incompleta");
  }
  return { employer: identity.employer, developer: identity.developer };
}

function signedFile(text: string, fileName: string, env: SigningEnv): SignedFile {
  const bytes = encodeLatin1(text);
  const { signature, signed, warning } = signFiscalFile(bytes, Date.now(), env);
  return {
    fileName,
    chunks: chunked(bytes),
    signature: signature ? toArrayBuffer(signature) : null,
    signatureFileName: detachedSignatureFileName(fileName),
    signed,
    warning,
  };
}

/** PDF assinado do comprovante (os dados vêm de `punches.receiptForPdf`). */
export async function receiptPdf(
  data: {
    receipt: PunchReceiptData;
    developer: { name: string; document: string | null } | null;
  },
  env: SigningEnv = process.env
): Promise<SignedPdf> {
  const { receipt, developer } = data;
  const now = Date.now();
  const holder = signingHolder(now, env);
  const signatureNote = holder
    ? `Assinado eletronicamente (PAdES) com o certificado ICP-Brasil de ${holder.name ?? "desenvolvedor"}${
        holder.document ? ` (${formatTaxId(holder.document) ?? holder.document})` : ""
      }.`
    : "Documento sem assinatura eletrônica: o certificado do desenvolvedor não está disponível.";
  const pdf = await renderPunchReceiptPdf({ receipt, developer, signatureNote, issuedAt: now });
  const signedPdf = await signPdf(
    pdf,
    { reason: "Comprovante de Registro de Ponto do Trabalhador (Portaria MTP 671/2021, art. 79)" },
    now,
    env
  );
  return {
    fileName: punchReceiptFileName(receipt),
    bytes: toArrayBuffer(signedPdf.bytes),
    signed: signedPdf.signed,
    warning: signedPdf.warning,
  };
}

/** AFD do período com o `.p7s`; `withoutCpf` lista quem marcou sem CPF. */
export async function afdFile(
  reader: FilesReader,
  period: { from: string; to: string },
  env: SigningEnv = process.env
): Promise<SignedFile & { recordCount: number; withoutCpf: MissingCpf[] }> {
  const { employer, developer } = fiscalIdentity(await reader.repIdentity(), "afd");
  const records: string[] = [];
  const withoutCpf = new Map<string, MissingCpf>();
  let afterNsr = 0;
  for (;;) {
    const page = await reader.afdPage({ ...period, afterNsr });
    records.push(...page.records);
    for (const person of page.withoutCpf) withoutCpf.set(person.userId, person);
    afterNsr = page.lastNsr;
    if (page.done) break;
  }
  const text = buildAfd({ employer, developer, ...period, generatedAt: Date.now(), records });
  return {
    ...signedFile(text, afdFileName(employer), env),
    recordCount: records.length,
    withoutCpf: [...withoutCpf.values()],
  };
}

/** AEJ do período (até 62 dias) com o `.p7s`; sem CPF de alguém, só a lista. */
export async function aejFile(
  reader: FilesReader,
  period: { from: string; to: string },
  env: SigningEnv = process.env
): Promise<
  | { status: "missingCpf"; missingCpf: MissingCpf[] }
  | ({ status: "ready"; peopleCount: number } & SignedFile)
> {
  const { employer, developer } = fiscalIdentity(await reader.repIdentity(), "aej");
  const chunks: AejChunk<string>[] = [];
  for (const part of splitPeriod(period.from, period.to, AEJ_CHUNK_DAYS)) {
    chunks.push(await reader.aejData(part));
  }
  const data = mergeAejChunks(chunks);
  if (data.missingCpf.length > 0) return { status: "missingCpf", missingCpf: data.missingCpf };
  const text = buildAej({
    employer,
    developer,
    ...period,
    generatedAt: Date.now(),
    schedules: data.schedules,
    people: data.people.map((person) => ({ cpf: person.cpf ?? "", name: person.name, marks: person.marks })),
  });
  return {
    status: "ready",
    ...signedFile(text, aejFileName(employer, period.from, period.to), env),
    peopleCount: data.people.length,
  };
}

/** O certificado de assinatura configurado (titular, validade), sem a chave. */
export function certificateStatus(env: SigningEnv = process.env): SigningCertificateStatus {
  return getSigningCertificateStatus(Date.now(), env);
}

/** PDF do espelho de ponto (o `view` de `sheet.get`, completado pelo app), assinado em PAdES. */
export async function timeSheetPdf(view: TimeSheetView, env: SigningEnv = process.env): Promise<SignedPdf> {
  const issuedAt = Date.now();
  const pdf = await renderTimeSheetPdf(view, { issuedAt });
  const signed = await signPdf(
    pdf,
    { reason: "Espelho de Ponto Eletrônico (Portaria MTP 671/2021, art. 84)" },
    issuedAt,
    env
  );
  return {
    fileName: timeSheetFileName(view.worker.name, view.sheet.year, view.sheet.month),
    bytes: toArrayBuffer(signed.bytes),
    signed: signed.signed,
    warning: signed.warning,
  };
}
