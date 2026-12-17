"use node";

/**
 * Assinatura CMS destacada no perfil CAdES-BES (ETSI EN 319 122-1, nível
 * B-B), a mesma estrutura que vai dentro do PDF no PAdES (ETSI EN 319 142-1,
 * SubFilter `ETSI.CAdES.detached`).
 *
 * `ContentInfo` com `SignedData` (RFC 5652) sem o conteúdo (destacada), SHA-256
 * como resumo, o certificado do signatário e a cadeia que veio com ele, e os
 * atributos assinados: content-type (id-data), message-digest,
 * signing-certificate-v2 (RFC 5035, o hash SHA-256 do certificado com o
 * emissor e o número de série) e, só no CAdES, signing-time (no PAdES a hora
 * vai no `/M` do dicionário da assinatura, e o atributo não pode estar).
 *
 * Só roda em actions Node: a chave privada é um `KeyObject` do `node:crypto`.
 */

import { createHash, sign, type KeyObject } from "node:crypto";
import {
  contextTag,
  derChildren,
  derNull,
  derOctetString,
  derOid,
  derSequence,
  derSetOf,
  derSmallInteger,
  derTlv,
  derUtcTime,
  readDer,
  withTag,
  type DerNode,
} from "./der";

export const OID = {
  data: "1.2.840.113549.1.7.1",
  signedData: "1.2.840.113549.1.7.2",
  sha256: "2.16.840.1.101.3.4.2.1",
  rsaEncryption: "1.2.840.113549.1.1.1",
  sha256WithRsa: "1.2.840.113549.1.1.11",
  ecdsaWithSha256: "1.2.840.10045.4.3.2",
  contentType: "1.2.840.113549.1.9.3",
  messageDigest: "1.2.840.113549.1.9.4",
  signingTime: "1.2.840.113549.1.9.5",
  signingCertificateV2: "1.2.840.113549.1.9.16.2.47",
} as const;

/** Quem assina: a chave e o certificado (DER), mais a cadeia que veio no arquivo. */
export type CmsSigner = {
  privateKey: KeyObject;
  certificate: Uint8Array;
  chain: Uint8Array[];
};

export function sha256(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(createHash("sha256").update(bytes).digest());
}

/** Emissor (Name) e número de série de um certificado X.509, como estão no DER. */
export function certificateIssuerAndSerial(certificate: Uint8Array): { issuer: DerNode; serial: DerNode } | null {
  const root = readDer(certificate);
  const tbs = root && derChildren(root)?.[0];
  const fields = tbs && derChildren(tbs);
  if (!fields) return null;
  // version [0] EXPLICIT é opcional (v1 não tem).
  const offset = fields[0]?.tag === contextTag(0, true) ? 1 : 0;
  const serial = fields[offset];
  const issuer = fields[offset + 2];
  if (!serial || !issuer) return null;
  return { issuer, serial };
}

function attribute(oid: string, value: Uint8Array): Uint8Array {
  return derSequence(derOid(oid), derSetOf([value]));
}

function signatureAlgorithm(key: KeyObject): Uint8Array {
  if (key.asymmetricKeyType === "ec") return derSequence(derOid(OID.ecdsaWithSha256));
  return derSequence(derOid(OID.sha256WithRsa), derNull());
}

export type CadesOptions = {
  /** Hora da assinatura (atributo signing-time); omita no PAdES. */
  signingTime?: Date;
};

/**
 * Assinatura destacada (DER) de `content`: o `.p7s` do AFD e do AEJ, ou o
 * `/Contents` do PDF no PAdES (aí `content` são os trechos do `/ByteRange`).
 */
export function createDetachedCadesSignature(
  content: Uint8Array,
  signer: CmsSigner,
  options: CadesOptions = {}
): Uint8Array {
  const id = certificateIssuerAndSerial(signer.certificate);
  if (!id) {
    // eslint-disable-next-line no-restricted-syntax -- certificado já validado ao carregar o arquivo; chegar aqui é defeito interno
    throw new Error("Certificado do signatário ilegível");
  }
  const sha256Algorithm = derSequence(derOid(OID.sha256));

  // ESSCertIDv2 sem hashAlgorithm (o padrão é SHA-256), com IssuerSerial:
  // GeneralNames com o emissor como directoryName ([4]) e o número de série.
  const essCertId = derSequence(
    derOctetString(sha256(signer.certificate)),
    derSequence(derSequence(derTlv(contextTag(4, true), id.issuer.bytes)), id.serial.bytes)
  );
  const attributes = [
    attribute(OID.contentType, derOid(OID.data)),
    attribute(OID.messageDigest, derOctetString(sha256(content))),
    attribute(OID.signingCertificateV2, derSequence(derSequence(essCertId))),
  ];
  if (options.signingTime) attributes.push(attribute(OID.signingTime, derUtcTime(options.signingTime)));

  // A assinatura cobre os atributos codificados como SET OF (RFC 5652, 5.4);
  // no SignerInfo eles vão com a tag [0] IMPLICIT.
  const signedAttributes = derSetOf(attributes);
  const signature = sign("sha256", signedAttributes, signer.privateKey);

  const signerInfo = derSequence(
    derSmallInteger(1),
    derSequence(id.issuer.bytes, id.serial.bytes),
    sha256Algorithm,
    withTag(signedAttributes, contextTag(0, true)),
    signatureAlgorithm(signer.privateKey),
    derOctetString(new Uint8Array(signature))
  );
  const signedData = derSequence(
    derSmallInteger(1),
    derSetOf([sha256Algorithm]),
    derSequence(derOid(OID.data)),
    derSetOf([signer.certificate, ...signer.chain], contextTag(0, true)),
    derSetOf([signerInfo])
  );
  return derSequence(derOid(OID.signedData), derTlv(contextTag(0, true), signedData));
}
