/**
 * DER (ASN.1) mínimo para montar e ler as estruturas da assinatura eletrônica
 * (CMS/CAdES, certificados X.509): TLV com tags de um byte, sem comprimento
 * indefinido. Trabalha sobre os bytes originais, então um certificado entra
 * na assinatura exatamente como veio do arquivo.
 */

export type DerNode = {
  /** Byte da tag (classe, construído e número). */
  tag: number;
  /** O TLV inteiro (tag, comprimento e conteúdo). */
  bytes: Uint8Array;
  /** Só o conteúdo. */
  content: Uint8Array;
};

export const DER_TAG = {
  INTEGER: 0x02,
  BIT_STRING: 0x03,
  OCTET_STRING: 0x04,
  NULL: 0x05,
  OID: 0x06,
  UTF8_STRING: 0x0c,
  PRINTABLE_STRING: 0x13,
  IA5_STRING: 0x16,
  UTC_TIME: 0x17,
  GENERALIZED_TIME: 0x18,
  SEQUENCE: 0x30,
  SET: 0x31,
} as const;

/** Tag de contexto `[n]` (construída para EXPLICIT e para IMPLICIT de SET/SEQUENCE). */
export function contextTag(n: number, constructed: boolean): number {
  return (constructed ? 0xa0 : 0x80) | n;
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

/** Lê o TLV que começa em `offset`; `null` se os bytes não formam um DER válido. */
export function readDer(bytes: Uint8Array, offset = 0): DerNode | null {
  if (offset + 2 > bytes.length) return null;
  const tag = bytes[offset]!;
  if ((tag & 0x1f) === 0x1f) return null; // tag de vários bytes: não usada aqui
  let length = bytes[offset + 1]!;
  let header = 2;
  if (length & 0x80) {
    const count = length & 0x7f;
    if (count === 0 || count > 4 || offset + 2 + count > bytes.length) return null;
    length = 0;
    for (let i = 0; i < count; i++) length = length * 256 + bytes[offset + 2 + i]!;
    header += count;
  }
  const end = offset + header + length;
  if (end > bytes.length) return null;
  return {
    tag,
    bytes: bytes.subarray(offset, end),
    content: bytes.subarray(offset + header, end),
  };
}

/** Os elementos de um TLV construído (SEQUENCE, SET, `[n]`); `null` se malformado. */
export function derChildren(node: DerNode): DerNode[] | null {
  const children: DerNode[] = [];
  let offset = 0;
  while (offset < node.content.length) {
    const child = readDer(node.content, offset);
    if (!child) return null;
    children.push(child);
    offset += child.bytes.length;
  }
  return children;
}

/** OID em texto ("1.2.840.113549.1.7.2") a partir do conteúdo de um OBJECT IDENTIFIER. */
export function decodeOid(content: Uint8Array): string {
  const parts: number[] = [];
  let value = 0;
  for (const byte of content) {
    value = value * 128 + (byte & 0x7f);
    if (!(byte & 0x80)) {
      if (parts.length === 0) {
        const first = value < 80 ? Math.floor(value / 40) : 2;
        parts.push(first, value - first * 40);
      } else {
        parts.push(value);
      }
      value = 0;
    }
  }
  return parts.join(".");
}

// ---------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function encodeLength(length: number): Uint8Array {
  if (length < 0x80) return Uint8Array.of(length);
  const bytes: number[] = [];
  for (let rest = length; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest % 256);
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}

export function derTlv(tag: number, ...parts: Uint8Array[]): Uint8Array {
  const content = concat(parts);
  return concat([Uint8Array.of(tag), encodeLength(content.length), content]);
}

export function derSequence(...items: Uint8Array[]): Uint8Array {
  return derTlv(DER_TAG.SEQUENCE, ...items);
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i]! - b[i]!;
  }
  return a.length - b.length;
}

/** SET OF em DER: os elementos em ordem crescente da codificação (X.690, 11.6). */
export function derSetOf(items: Uint8Array[], tag: number = DER_TAG.SET): Uint8Array {
  return derTlv(tag, ...[...items].sort(compareBytes));
}

export function derOid(oid: string): Uint8Array {
  const parts = oid.split(".").map(Number);
  const values = [parts[0]! * 40 + parts[1]!, ...parts.slice(2)];
  const bytes: number[] = [];
  for (const value of values) {
    const chunk: number[] = [];
    let rest = value;
    do {
      chunk.unshift(rest % 128);
      rest = Math.floor(rest / 128);
    } while (rest > 0);
    for (let i = 0; i < chunk.length - 1; i++) chunk[i]! |= 0x80;
    bytes.push(...chunk);
  }
  return derTlv(DER_TAG.OID, Uint8Array.from(bytes));
}

export function derSmallInteger(value: number): Uint8Array {
  return derTlv(DER_TAG.INTEGER, Uint8Array.of(value));
}

export function derNull(): Uint8Array {
  return Uint8Array.of(DER_TAG.NULL, 0);
}

export function derOctetString(bytes: Uint8Array): Uint8Array {
  return derTlv(DER_TAG.OCTET_STRING, bytes);
}

/** UTCTime (AAMMDDHHMMSSZ), como o RFC 5652 pede para datas de 1950 a 2049. */
export function derUtcTime(date: Date): Uint8Array {
  const pad = (value: number) => String(value).padStart(2, "0");
  const text =
    pad(date.getUTCFullYear() % 100) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    "Z";
  return derTlv(DER_TAG.UTC_TIME, new TextEncoder().encode(text));
}

/** Troca a tag de um TLV pronto (ex.: SET → `[0] IMPLICIT`). */
export function withTag(encoded: Uint8Array, tag: number): Uint8Array {
  const copy = encoded.slice();
  copy[0] = tag;
  return copy;
}
