"use node";

/**
 * Certificado A1 (PKCS#12, ".pfx"/".p12") para assinaturas eletrônicas: abre
 * o arquivo com a senha, separa a chave, o certificado dela e a cadeia, e
 * descreve o certificado (titular, CNPJ do e-CNPJ ICP-Brasil, emissor,
 * validade) sem expor a chave.
 *
 * O `node-forge` só abre o PKCS#12 (inclusive os cifrados com 3DES/RC2 que
 * muitas ACs ainda usam, e os PBES2/AES do OpenSSL 3); a chave vira um
 * `KeyObject` do `node:crypto`, que assina, e os certificados seguem em DER.
 */

import { Buffer } from "node:buffer";
import { createPrivateKey, createPublicKey, X509Certificate, type KeyObject } from "node:crypto";
import forge from "node-forge";
// eslint-disable-next-line @convex-dev/import-wrong-runtime -- este arquivo também é "use node"
import type { CmsSigner } from "./cms";
import { decodeOid, derChildren, contextTag, DER_TAG, readDer, type DerNode } from "./der";

/** OID do CNPJ do titular no SubjectAltName (otherName) do e-CNPJ ICP-Brasil (DOC-ICP-04). */
const ICP_BRASIL_CNPJ_OID = "2.16.76.1.3.3";
const SUBJECT_ALT_NAME_OID = "2.5.29.17";
const DAY_MS = 86_400_000;

export type CertificateDescription = {
  holderName: string | null;
  holderDocument: string | null;
  issuerName: string | null;
  serialNumber: string;
  notBefore: number;
  notAfter: number;
  icpBrasil: boolean;
  selfSigned: boolean;
};

export type LoadedCertificate =
  | { ok: true; signer: CmsSigner; description: CertificateDescription }
  | { ok: false };

function binaryToBytes(binary: string): Uint8Array {
  return Uint8Array.from(Buffer.from(binary, "binary"));
}

function spki(key: KeyObject): string {
  return key.export({ type: "spki", format: "der" }).toString("base64");
}

/**
 * Abre um PKCS#12. `{ ok: false }` quando o arquivo ou a senha não abrem ou
 * não há uma chave com o certificado correspondente. Nenhum detalhe do erro
 * sai daqui (a mensagem do `node-forge` pode citar o conteúdo do arquivo).
 */
export function loadPkcs12(pfx: Uint8Array, password: string): LoadedCertificate {
  try {
    const p12 = forge.pkcs12.pkcs12FromAsn1(
      forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(pfx).toString("binary"))),
      false,
      password
    );
    const keys: KeyObject[] = [];
    for (const bagType of [forge.pki.oids.pkcs8ShroudedKeyBag!, forge.pki.oids.keyBag!]) {
      for (const bag of p12.getBags({ bagType })[bagType] ?? []) {
        // Chave RSA: o forge a lê; outras (EC) ficam como PrivateKeyInfo.
        const info = bag.key
          ? forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(bag.key))
          : bag.asn1;
        if (!info) continue;
        keys.push(
          createPrivateKey({
            key: Buffer.from(forge.asn1.toDer(info).getBytes(), "binary"),
            format: "der",
            type: "pkcs8",
          })
        );
      }
    }
    const certBag = forge.pki.oids.certBag!;
    const certificates: Uint8Array[] = [];
    for (const bag of p12.getBags({ bagType: certBag })[certBag] ?? []) {
      const asn1 = bag.cert ? forge.pki.certificateToAsn1(bag.cert) : bag.asn1;
      if (asn1) certificates.push(binaryToBytes(forge.asn1.toDer(asn1).getBytes()));
    }
    for (const privateKey of keys) {
      const publicKey = spki(createPublicKey(privateKey));
      const index = certificates.findIndex(
        (der) => spki(new X509Certificate(der).publicKey) === publicKey
      );
      if (index < 0) continue;
      const certificate = certificates[index]!;
      const chain = certificates.filter((_, i) => i !== index);
      return {
        ok: true,
        signer: { privateKey, certificate, chain },
        description: describeCertificate(certificate, chain),
      };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

/** Primeiro valor de um atributo ("CN") num DN do `X509Certificate` ("CN=...\nO=..."). */
function dnAttribute(dn: string, name: string): string | null {
  for (const line of dn.split("\n")) {
    const [key, ...rest] = line.split("=");
    if (key?.trim() === name) return rest.join("=").trim() || null;
  }
  return null;
}

function textOf(node: DerNode): string | null {
  const text = new TextDecoder("latin1").decode(node.content);
  return text || null;
}

/** CNPJ do otherName 2.16.76.1.3.3 do SubjectAltName, quando o certificado traz. */
function icpBrasilCnpj(certificate: Uint8Array): string | null {
  const root = readDer(certificate);
  const tbs = root && derChildren(root)?.[0];
  const fields = tbs ? derChildren(tbs) : null;
  const extensions = fields?.find((field) => field.tag === contextTag(3, true));
  const list = extensions && derChildren(extensions)?.[0];
  for (const extension of (list && derChildren(list)) ?? []) {
    const parts = derChildren(extension);
    if (!parts || parts[0]?.tag !== DER_TAG.OID || decodeOid(parts[0].content) !== SUBJECT_ALT_NAME_OID) {
      continue;
    }
    const value = parts[parts.length - 1]!;
    const names = readDer(value.content);
    for (const name of (names && derChildren(names)) ?? []) {
      if (name.tag !== contextTag(0, true)) continue; // otherName
      const [typeId, wrapped] = derChildren(name) ?? [];
      if (!typeId || !wrapped || decodeOid(typeId.content) !== ICP_BRASIL_CNPJ_OID) continue;
      const inner = readDer(wrapped.content);
      const digits = (inner && textOf(inner))?.replace(/\D/g, "") ?? "";
      if (digits.length >= 14) return digits.slice(0, 14);
    }
  }
  return null;
}

export function describeCertificate(certificate: Uint8Array, chain: Uint8Array[]): CertificateDescription {
  const x509 = new X509Certificate(certificate);
  const commonName = dnAttribute(x509.subject, "CN");
  // e-CNPJ: o CN é "RAZÃO SOCIAL:CNPJ".
  const cnMatch = commonName?.match(/^(.*?):(\d{14})$/);
  const holderDocument = icpBrasilCnpj(certificate) ?? cnMatch?.[2] ?? null;
  const all = [x509, ...chain.map((der) => new X509Certificate(der))];
  return {
    holderName: cnMatch?.[1]?.trim() || commonName,
    holderDocument,
    issuerName: dnAttribute(x509.issuer, "CN") ?? dnAttribute(x509.issuer, "O"),
    serialNumber: x509.serialNumber,
    notBefore: Date.parse(x509.validFrom),
    notAfter: Date.parse(x509.validTo),
    icpBrasil: all.some((cert) => dnAttribute(cert.subject, "O") === "ICP-Brasil"),
    selfSigned: x509.issuer === x509.subject && x509.verify(x509.publicKey),
  };
}

/** Dias inteiros de `now` até o vencimento (negativo depois dele). */
export function daysUntil(notAfter: number, now: number): number {
  return Math.floor((notAfter - now) / DAY_MS);
}
