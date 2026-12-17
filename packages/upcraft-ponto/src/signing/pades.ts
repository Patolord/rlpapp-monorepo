"use node";

/**
 * Assinatura PAdES de um PDF (ETSI EN 319 142-1, nível B-B; ISO 32000-1,
 * 12.8): um campo de assinatura invisível na primeira página, o dicionário
 * `/Sig` com `/Filter /Adobe.PPKLite`, `/SubFilter /ETSI.CAdES.detached`, a
 * hora em `/M` e um CMS destacado (`lib/cms.ts`, sem signing-time) em
 * `/Contents`, sobre os bytes do `/ByteRange`: o arquivo inteiro menos o
 * próprio `/Contents`.
 *
 * O `pdf-lib` grava o PDF com um espaço reservado; depois o `/ByteRange` e a
 * assinatura são escritos no lugar, sem mudar o tamanho do arquivo.
 */

import { Buffer } from "node:buffer";
import { PDFDocument, PDFHexString, PDFName, PDFString } from "pdf-lib";
// eslint-disable-next-line @convex-dev/import-wrong-runtime -- este arquivo também é "use node"
import { createDetachedCadesSignature, type CmsSigner } from "./cms";

/** Bytes reservados para o CMS (certificado, cadeia ICP-Brasil e assinatura cabem com folga). */
export const PADES_SIGNATURE_BYTES = 16_384;
const BYTE_RANGE_PLACEHOLDER = "**********";

export type PadesOptions = {
  signingTime: Date;
  /** Motivo (`/Reason`), nome do signatário (`/Name`) e local (`/Location`). */
  reason: string;
  name?: string | null;
  location?: string | null;
};

function indexOf(haystack: Buffer, needle: string, from = 0): number {
  return haystack.indexOf(Buffer.from(needle, "latin1"), from);
}

export async function signPdfPades(pdf: Uint8Array, signer: CmsSigner, options: PadesOptions): Promise<Uint8Array> {
  const document = await PDFDocument.load(pdf, { updateMetadata: false });
  const context = document.context;
  const placeholder = "0".repeat(PADES_SIGNATURE_BYTES * 2);

  const signature = context.obj({
    Type: "Sig",
    Filter: "Adobe.PPKLite",
    SubFilter: "ETSI.CAdES.detached",
    ByteRange: [0, BYTE_RANGE_PLACEHOLDER, BYTE_RANGE_PLACEHOLDER, BYTE_RANGE_PLACEHOLDER],
    Contents: PDFHexString.of(placeholder),
    M: PDFString.fromDate(options.signingTime),
    Reason: PDFHexString.fromText(options.reason),
    ...(options.name ? { Name: PDFHexString.fromText(options.name) } : {}),
    ...(options.location ? { Location: PDFHexString.fromText(options.location) } : {}),
  });
  const signatureRef = context.register(signature);
  const page = document.getPage(0);
  const widget = context.obj({
    Type: "Annot",
    Subtype: "Widget",
    FT: "Sig",
    Rect: [0, 0, 0, 0],
    V: signatureRef,
    T: PDFHexString.fromText("Assinatura do REP-P"),
    // Imprimir (4) + travado (128): o campo invisível não se edita.
    F: 132,
    P: page.ref,
  });
  const widgetRef = context.register(widget);
  page.node.addAnnot(widgetRef);
  document.catalog.set(PDFName.of("AcroForm"), context.obj({ SigFlags: 3, Fields: [widgetRef] }));

  const saved = Buffer.from(
    await document.save({ useObjectStreams: false, updateFieldAppearances: false })
  );

  const contentsStart = indexOf(saved, `<${placeholder}>`);
  const byteRangeKey = saved.lastIndexOf(Buffer.from("/ByteRange", "latin1"));
  const open = byteRangeKey < 0 ? -1 : indexOf(saved, "[", byteRangeKey);
  const close = open < 0 ? -1 : indexOf(saved, "]", open);
  if (contentsStart < 0 || close < 0) {
    // eslint-disable-next-line no-restricted-syntax -- o pdf-lib sempre grava o espaço reservado; faltar é defeito interno
    throw new Error("PDF sem o espaço reservado da assinatura");
  }
  const contentsEnd = contentsStart + placeholder.length + 2;
  const byteRange = [0, contentsStart, contentsEnd, saved.length - contentsEnd];
  const byteRangeText = `[${byteRange.join(" ")}]`;
  const slot = close - open + 1;
  if (byteRangeText.length > slot) {
    // eslint-disable-next-line no-restricted-syntax -- só com PDFs de mais de 1 GB; defeito interno
    throw new Error("ByteRange não cabe no espaço reservado");
  }
  saved.write(byteRangeText.padEnd(slot, " "), open, "latin1");

  const signedBytes = Buffer.concat([saved.subarray(0, contentsStart), saved.subarray(contentsEnd)]);
  const cms = createDetachedCadesSignature(signedBytes, signer);
  if (cms.length > PADES_SIGNATURE_BYTES) {
    // eslint-disable-next-line no-restricted-syntax -- cadeia de certificados maior que o espaço reservado; defeito interno
    throw new Error("Assinatura maior que o espaço reservado no PDF");
  }
  saved.write(Buffer.from(cms).toString("hex").padEnd(placeholder.length, "0"), contentsStart + 1, "latin1");
  return new Uint8Array(saved);
}
