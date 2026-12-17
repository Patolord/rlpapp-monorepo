"use node";

/**
 * Ponto (REP-P): o certificado ICP-Brasil da desenvolvedora (e-CNPJ A1) que
 * assina as saídas do REP (Portaria MTP nº 671/2021, arts. 86 a 88): o PDF do
 * comprovante em PAdES (art. 88, § 1º) e o AFD e o AEJ com `.p7s` destacado
 * em CAdES (art. 88, § 2º). O espelho de ponto também sai assinado (o art. 84
 * não exige; é a mesma assinatura do comprovante).
 *
 * Este é o único lugar que lê o certificado: o PKCS#12 em base64 e a senha
 * vêm das variáveis do deployment (Doppler em dev, Convex Dashboard nos
 * deployments) e só existem dentro da action Node. Nada aqui grava em log nem
 * devolve a chave ou a senha. Sem certificado (ou vencido, ou ilegível), os
 * arquivos saem sem assinatura e com um aviso: nada é bloqueado.
 */

import {
  canSignWith,
  CERTIFICATE_EXPIRING_DAYS,
  unsignedWarning,
  type SignatureOutcome,
  type SigningCertificateStatus,
} from "@rlpapp/shared/rh/repSignature";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { env } from "../../_generated/server";
// eslint-disable-next-line @convex-dev/import-wrong-runtime -- este arquivo também é "use node"
import { createDetachedCadesSignature, type CmsSigner } from "../../lib/cms";
// eslint-disable-next-line @convex-dev/import-wrong-runtime -- este arquivo também é "use node"
import { signPdfPades } from "../../lib/pades";
// eslint-disable-next-line @convex-dev/import-wrong-runtime -- este arquivo também é "use node"
import { daysUntil, loadPkcs12, type LoadedCertificate } from "../../lib/signingCertificate";

/**
 * O PKCS#12 em base64 pode passar dos 8 KiB de uma variável do Convex (com a
 * cadeia ICP-Brasil inteira): continua, nesta ordem, nas variáveis `_2` e `_3`.
 */
const PFX_VARIABLES = [
  "PONTO_SIGNING_PFX_BASE64",
  "PONTO_SIGNING_PFX_BASE64_2",
  "PONTO_SIGNING_PFX_BASE64_3",
] as const;

type Secrets = { pfx: Uint8Array; password: string; fingerprint: string };

function readSecrets(): Secrets | null {
  const base64 = PFX_VARIABLES.map((name) => env[name] ?? "")
    .join("")
    .replace(/\s+/g, "");
  if (!base64) return null;
  const password = env.PONTO_SIGNING_PFX_PASSWORD ?? "";
  return {
    pfx: new Uint8Array(Buffer.from(base64, "base64")),
    password,
    fingerprint: createHash("sha256").update(base64).update("\0").update(password).digest("hex"),
  };
}

// A action Node é reaproveitada entre chamadas: abrir o PKCS#12 (PBKDF) uma
// vez por certificado basta. Trocar as variáveis muda a impressão e reabre.
let cached: { fingerprint: string; loaded: LoadedCertificate } | null = null;

function loadCertificate(): LoadedCertificate | null {
  const secrets = readSecrets();
  if (!secrets) {
    cached = null;
    return null;
  }
  if (cached?.fingerprint !== secrets.fingerprint) {
    cached = { fingerprint: secrets.fingerprint, loaded: loadPkcs12(secrets.pfx, secrets.password) };
  }
  return cached.loaded;
}

const EMPTY_STATUS: Omit<SigningCertificateStatus, "state"> = {
  holderName: null,
  holderDocument: null,
  issuerName: null,
  serialNumber: null,
  notBefore: null,
  notAfter: null,
  daysLeft: null,
  icpBrasil: false,
  selfSigned: false,
};

function resolve(now: number): { status: SigningCertificateStatus; signer: CmsSigner | null } {
  const loaded = loadCertificate();
  if (!loaded) return { status: { state: "missing", ...EMPTY_STATUS }, signer: null };
  if (!loaded.ok) return { status: { state: "invalid", ...EMPTY_STATUS }, signer: null };
  const { description } = loaded;
  const daysLeft = daysUntil(description.notAfter, now);
  const state =
    now < description.notBefore
      ? "not_yet_valid"
      : now > description.notAfter
        ? "expired"
        : daysLeft <= CERTIFICATE_EXPIRING_DAYS
          ? "expiring"
          : "valid";
  const status: SigningCertificateStatus = { state, ...description, daysLeft };
  return { status, signer: canSignWith(state) ? loaded.signer : null };
}

/** O certificado configurado, para Configurações (sem a chave). */
export function getSigningCertificateStatus(now: number): SigningCertificateStatus {
  return resolve(now).status;
}

function outcome(status: SigningCertificateStatus, signed: boolean): SignatureOutcome {
  return { signed, warning: signed ? null : unsignedWarning(status) };
}

/**
 * Assinatura CAdES destacada dos bytes exatos de um arquivo fiscal (AFD ou
 * AEJ), o `.p7s` que vai ao lado dele. `null` sem certificado válido.
 */
export function signFiscalFile(
  bytes: Uint8Array,
  now: number
): { signature: Uint8Array | null } & SignatureOutcome {
  const { status, signer } = resolve(now);
  const signature = signer ? createDetachedCadesSignature(bytes, signer, { signingTime: new Date(now) }) : null;
  return { signature, ...outcome(status, signature !== null) };
}

/** Quem assina, para o texto do documento (antes de gerar o PDF). */
export function signingHolder(now: number): { name: string | null; document: string | null } | null {
  const { status, signer } = resolve(now);
  return signer ? { name: status.holderName, document: status.holderDocument } : null;
}

/** O PDF assinado em PAdES; sem certificado válido, o mesmo PDF e o aviso. */
export async function signPdf(
  pdf: Uint8Array,
  options: { reason: string; location?: string | null },
  now: number
): Promise<{ bytes: Uint8Array } & SignatureOutcome> {
  const { status, signer } = resolve(now);
  if (!signer) return { bytes: pdf, ...outcome(status, false) };
  const bytes = await signPdfPades(pdf, signer, {
    signingTime: new Date(now),
    reason: options.reason,
    name: status.holderName,
    location: options.location ?? null,
  });
  return { bytes, ...outcome(status, true) };
}
