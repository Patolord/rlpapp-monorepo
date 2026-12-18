/**
 * Ponto (REP-P): o Comprovante de Registro de Ponto do Trabalhador em PDF
 * (Portaria MTP nº 671/2021, arts. 79 e 80, parágrafo único, I), montado no
 * servidor com o `pdf-lib` a partir de `buildPunchReceiptData`, com as mesmas
 * linhas e rótulos que o app e o painel mostram (`punchReceiptRows`). A
 * assinatura PAdES entra depois, sobre estes bytes (`certificate.ts`).
 *
 * É gerado a cada pedido, não guardado: a marcação, o NSR, o CPF e o hash
 * gravados não mudam, então o comprovante diz sempre o mesmo, e a assinatura
 * sai com o certificado vigente (um certificado renovado vale para os
 * comprovantes antigos também).
 */

import { formatTaxId } from "../component/lib/format";
import {
  PUNCH_RECEIPT_TITLE,
  punchReceiptMissing,
  punchReceiptRows,
  type PunchReceiptData,
} from "../logic/punchReceipt";
import { PRODUCT_NAME, PRODUCT_VERSION } from "../logic/product";
import { formatSheetDateTime } from "../logic/timeSheet";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { pdfText, wrap } from "./sheetPdf";

/** A5 em pé: o comprovante é curto. */
const PAGE: [number, number] = [419.53, 595.28];
const MARGIN = 36;
const WIDTH = PAGE[0] - 2 * MARGIN;
const LABEL = 7.5;
const VALUE = 10;
const SMALL = 7;
const INK = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.4, 0.4, 0.45);
const RULE = rgb(0.82, 0.82, 0.85);
const WARN = rgb(0.6, 0.3, 0);

export type ReceiptPdfInput = {
  receipt: PunchReceiptData;
  /** Desenvolvedora do REP-P (a titular do certificado que assina). */
  developer: { name: string; document: string | null } | null;
  /** Texto sobre a assinatura no rodapé (assinado ou o aviso de sem assinatura). */
  signatureNote: string;
  issuedAt: number;
};

export async function renderPunchReceiptPdf(input: ReceiptPdfInput): Promise<Uint8Array> {
  const { receipt } = input;
  const doc = await PDFDocument.create();
  const issued = new Date(input.issuedAt);
  doc.setTitle(pdfText(`${PUNCH_RECEIPT_TITLE} - NSR ${receipt.nsr}`));
  doc.setAuthor(pdfText(receipt.employerName ?? ""));
  doc.setSubject("Comprovante de Registro de Ponto do Trabalhador (Portaria MTP 671/2021, art. 79)");
  doc.setCreator(`REP-P ${PRODUCT_NAME} ${PRODUCT_VERSION}`);
  doc.setProducer(`REP-P ${PRODUCT_NAME} ${PRODUCT_VERSION}`);
  doc.setCreationDate(issued);
  doc.setModificationDate(issued);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);
  const page = doc.addPage(PAGE);
  let y = PAGE[1] - MARGIN;

  for (const line of wrap(PUNCH_RECEIPT_TITLE, bold, 13, WIDTH)) {
    page.drawText(line, {
      x: MARGIN + (WIDTH - bold.widthOfTextAtSize(line, 13)) / 2,
      y: y - 13,
      size: 13,
      font: bold,
      color: INK,
    });
    y -= 17;
  }
  y -= 6;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE[0] - MARGIN, y }, thickness: 0.5, color: RULE });
  y -= 10;

  for (const row of punchReceiptRows(receipt)) {
    page.drawText(pdfText(row.label), { x: MARGIN, y: y - LABEL, size: LABEL, font: regular, color: MUTED });
    y -= LABEL + 3;
    const font = row.key === "hash" ? mono : row.key === "nsr" || row.key === "punchedAt" ? bold : regular;
    const size = row.key === "hash" ? 8 : VALUE;
    // O hash não tem espaços: quebra em pedaços que cabem na linha.
    const lines =
      row.key === "hash" ? (row.value.match(/.{1,40}/g) ?? [row.value]) : wrap(row.value, font, size, WIDTH);
    for (const line of lines) {
      page.drawText(pdfText(line), { x: MARGIN, y: y - size, size, font, color: INK });
      y -= size + 3;
    }
    y -= 6;
  }

  const missing = punchReceiptMissing(receipt);
  if (missing.length > 0) {
    for (const line of wrap(`${missing.join(". ")}.`, regular, SMALL, WIDTH)) {
      page.drawText(line, { x: MARGIN, y: y - SMALL, size: SMALL, font: regular, color: WARN });
      y -= SMALL + 2;
    }
    y -= 4;
  }

  page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE[0] - MARGIN, y }, thickness: 0.5, color: RULE });
  y -= 8;
  const developer = input.developer
    ? `Programa REP-P desenvolvido por ${input.developer.name}${
        input.developer.document ? ` (${formatTaxId(input.developer.document) ?? input.developer.document})` : ""
      }.`
    : null;
  const footer = [developer, input.signatureNote, `Emitido em ${formatSheetDateTime(input.issuedAt)}.`];
  for (const text of footer) {
    if (!text) continue;
    for (const line of wrap(text, regular, SMALL, WIDTH)) {
      page.drawText(line, { x: MARGIN, y: y - SMALL, size: SMALL, font: regular, color: MUTED });
      y -= SMALL + 2;
    }
  }
  return await doc.save();
}
