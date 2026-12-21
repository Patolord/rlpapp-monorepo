/**
 * Certificados de teste para a assinatura do REP-P, gerados na hora (nenhuma
 * chave fica no repositório): uma AC "ICP-Brasil" de mentira e um e-CNPJ
 * emitido por ela, empacotados num PKCS#12 como o A1 real. E o que os testes
 * usam para conferir um CMS (CAdES/PAdES) por conta própria.
 */

import { Buffer } from "node:buffer";
import { createHash, generateKeyPairSync, verify, X509Certificate } from "node:crypto";
import forge from "node-forge";
import { expect } from "vitest";
import {
  contextTag,
  decodeOid,
  derChildren,
  derOctetString,
  derOid,
  derSequence,
  derTlv,
  DER_TAG,
  readDer,
  type DerNode,
} from "../../src/signing/der";

export const TEST_CNPJ = "11444777000161";
export const TEST_HOLDER = "UPCRAFTCREW TECNOLOGIA LTDA";
export const PFX_PASSWORD = "senha-de-teste";

const DAY_MS = 86_400_000;

function rsaKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    privateKey: forge.pki.privateKeyFromPem(privateKey.export({ type: "pkcs1", format: "pem" }).toString()),
    publicKey: forge.pki.publicKeyFromPem(publicKey.export({ type: "spki", format: "pem" }).toString()),
  };
}

function binary(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("binary");
}

/** SubjectAltName com o CNPJ no otherName 2.16.76.1.3.3, como no e-CNPJ. */
function icpSubjectAltName(cnpj: string): string {
  const otherName = derTlv(
    contextTag(0, true),
    derOid("2.16.76.1.3.3"),
    derTlv(contextTag(0, true), derOctetString(new TextEncoder().encode(cnpj)))
  );
  return binary(derSequence(otherName));
}

export type TestCertificate = {
  /** PKCS#12 em base64, como vai na variável de ambiente. */
  pfxBase64: string;
  leafDer: Uint8Array;
  caDer: Uint8Array;
};

export function createTestCertificate(
  options: { notBefore?: number; notAfter?: number; algorithm?: "3des" | "aes256" } = {}
): TestCertificate {
  const now = Date.now();
  const ca = rsaKeyPair();
  const caCert = forge.pki.createCertificate();
  caCert.publicKey = ca.publicKey;
  caCert.serialNumber = "01";
  caCert.validity.notBefore = new Date(now - 30 * DAY_MS);
  caCert.validity.notAfter = new Date(now + 3650 * DAY_MS);
  const caName = [
    { shortName: "C", value: "BR" },
    { shortName: "O", value: "ICP-Brasil" },
    { shortName: "CN", value: "AC Teste RLP" },
  ];
  caCert.setSubject(caName);
  caCert.setIssuer(caName);
  caCert.setExtensions([{ name: "basicConstraints", cA: true }]);
  caCert.sign(ca.privateKey, forge.md.sha256.create());

  const leaf = rsaKeyPair();
  const leafCert = forge.pki.createCertificate();
  leafCert.publicKey = leaf.publicKey;
  leafCert.serialNumber = "0a1b2c";
  leafCert.validity.notBefore = new Date(options.notBefore ?? now - DAY_MS);
  leafCert.validity.notAfter = new Date(options.notAfter ?? now + 365 * DAY_MS);
  leafCert.setSubject([
    { shortName: "C", value: "BR" },
    { shortName: "O", value: "ICP-Brasil" },
    { shortName: "CN", value: `${TEST_HOLDER}:${TEST_CNPJ}` },
  ]);
  leafCert.setIssuer(caName);
  leafCert.setExtensions([
    { name: "keyUsage", digitalSignature: true, nonRepudiation: true },
    { id: "2.5.29.17", value: icpSubjectAltName(TEST_CNPJ) },
  ]);
  leafCert.sign(ca.privateKey, forge.md.sha256.create());

  const p12 = forge.pkcs12.toPkcs12Asn1(leaf.privateKey, [leafCert, caCert], PFX_PASSWORD, {
    algorithm: options.algorithm ?? "3des",
  });
  const toDer = (cert: forge.pki.Certificate) =>
    new Uint8Array(Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(), "binary"));
  return {
    pfxBase64: Buffer.from(forge.asn1.toDer(p12).getBytes(), "binary").toString("base64"),
    leafDer: toDer(leafCert),
    caDer: toDer(caCert),
  };
}

// ---------------------------------------------------------------------------
// Conferência de um CMS destacado
// ---------------------------------------------------------------------------

function children(node: DerNode | null | undefined): DerNode[] {
  const list = node ? derChildren(node) : null;
  if (!list) throw new Error("DER malformado");
  return list;
}

export type ParsedCms = {
  certificates: Uint8Array[];
  attributes: Map<string, DerNode>;
  digestAlgorithm: string;
  signatureAlgorithm: string;
};

/**
 * Lê um CMS destacado, confere que não traz o conteúdo, que o
 * message-digest é o SHA-256 de `content` e que a assinatura dos atributos
 * confere com a chave do certificado do signatário (o primeiro do conjunto
 * cujo emissor e número de série batem com o SignerInfo).
 */
export function verifyDetachedCms(cms: Uint8Array, content: Uint8Array): ParsedCms {
  const root = readDer(cms);
  expect(root?.bytes.length).toBe(cms.length);
  const [contentType, wrapped] = children(root);
  expect(decodeOid(contentType!.content)).toBe("1.2.840.113549.1.7.2");
  const signedData = children(wrapped)[0]!;
  const [version, digestAlgorithms, encap, ...rest] = children(signedData);
  expect(version!.content[0]).toBe(1);
  expect(decodeOid(children(children(digestAlgorithms)[0])[0]!.content)).toBe("2.16.840.1.101.3.4.2.1");
  // Destacada: só o tipo do conteúdo, sem eContent.
  const encapParts = children(encap);
  expect(encapParts).toHaveLength(1);
  expect(decodeOid(encapParts[0]!.content)).toBe("1.2.840.113549.1.7.1");
  const certSet = rest.find((node) => node.tag === contextTag(0, true))!;
  const certificates = children(certSet).map((node) => node.bytes.slice());
  const signerInfos = rest[rest.length - 1]!;
  expect(signerInfos.tag).toBe(DER_TAG.SET);
  const signerInfo = children(signerInfos)[0]!;
  const [, sid, digestAlgorithm, signedAttrs, signatureAlgorithm, signature] = children(signerInfo);
  expect(signedAttrs!.tag).toBe(contextTag(0, true));

  const attributes = new Map<string, DerNode>();
  for (const attribute of children(signedAttrs)) {
    const [oid, values] = children(attribute);
    attributes.set(decodeOid(oid!.content), children(values)[0]!);
  }
  expect(decodeOid(attributes.get("1.2.840.113549.1.9.3")!.content)).toBe("1.2.840.113549.1.7.1");
  const digest = createHash("sha256").update(content).digest();
  expect(Buffer.from(attributes.get("1.2.840.113549.1.9.4")!.content).equals(digest)).toBe(true);

  // O certificado do signatário (emissor + número de série do SignerInfo).
  const [sidIssuer, sidSerial] = children(sid);
  const signerCert = certificates.find((der) => {
    const x509 = new X509Certificate(der);
    return (
      x509.serialNumber.toLowerCase().replace(/^0+/, "") ===
        Buffer.from(sidSerial!.content).toString("hex").replace(/^0+/, "") &&
      Buffer.from(sidIssuer!.bytes).equals(issuerOf(der))
    );
  });
  expect(signerCert).toBeDefined();

  // signing-certificate-v2: hash SHA-256 do certificado do signatário.
  const signingCertificate = attributes.get("1.2.840.113549.1.9.16.2.47");
  expect(signingCertificate).toBeDefined();
  const essCertId = children(children(signingCertificate)[0])[0]!;
  const certHash = children(essCertId)[0]!;
  expect(Buffer.from(certHash.content).equals(createHash("sha256").update(signerCert!).digest())).toBe(true);

  // A assinatura cobre os atributos como SET OF (tag 0x31).
  const signedBytes = Buffer.from(signedAttrs!.bytes);
  signedBytes[0] = DER_TAG.SET;
  const ok = verify("sha256", signedBytes, new X509Certificate(signerCert!).publicKey, Buffer.from(signature!.content));
  expect(ok).toBe(true);
  return {
    certificates,
    attributes,
    digestAlgorithm: decodeOid(children(digestAlgorithm)[0]!.content),
    signatureAlgorithm: decodeOid(children(signatureAlgorithm)[0]!.content),
  };
}

function issuerOf(certificate: Uint8Array): Buffer {
  const fields = children(children(readDer(certificate))[0]);
  const offset = fields[0]!.tag === contextTag(0, true) ? 1 : 0;
  return Buffer.from(fields[offset + 2]!.bytes);
}

export type ParsedPades = { cms: Uint8Array; signedContent: Uint8Array; byteRange: number[]; text: string };

/**
 * Confere o PAdES: o `/ByteRange` cobre o arquivo inteiro menos o
 * `/Contents` (o hexadecimal entre `<` e `>`), e o CMS dentro dele confere
 * com esses bytes.
 */
export function verifyPades(pdf: Uint8Array): ParsedPades & ParsedCms {
  const text = Buffer.from(pdf).toString("latin1");
  const match = text.match(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/);
  expect(match).not.toBeNull();
  const byteRange = match!.slice(1).map(Number);
  const [start, firstLength, secondStart, secondLength] = byteRange as [number, number, number, number];
  expect(start).toBe(0);
  expect(secondStart + secondLength).toBe(pdf.length);
  const hole = text.slice(firstLength, secondStart);
  expect(hole).toMatch(/^<[0-9a-f]+>$/);
  expect(text.slice(firstLength - 10, firstLength)).toContain("/Contents");
  const cmsHex = hole.slice(1, -1);
  const padded = Buffer.from(cmsHex, "hex");
  const cmsLength = readDer(new Uint8Array(padded))!.bytes.length;
  const cms = new Uint8Array(padded.subarray(0, cmsLength));
  const signedContent = new Uint8Array(
    Buffer.concat([Buffer.from(pdf.subarray(0, firstLength)), Buffer.from(pdf.subarray(secondStart))])
  );
  return { cms, signedContent, byteRange, text, ...verifyDetachedCms(cms, signedContent) };
}

export function concatChunks(chunks: ArrayBuffer[]): Uint8Array {
  return new Uint8Array(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
}
