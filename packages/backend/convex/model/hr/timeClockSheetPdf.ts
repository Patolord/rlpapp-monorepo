/**
 * Ponto: o espelho de ponto em PDF (A4 deitado), montado no servidor com o
 * `pdf-lib` a partir do mesmo espelho que o painel e o app mostram. Fica no
 * servidor para a assinatura eletrônica (PAdES, com o certificado ICP-Brasil
 * da desenvolvedora do REP-P, `timeClockSigning.ts`) entrar como um passo
 * sobre estes bytes, sem o certificado sair do backend.
 *
 * Fontes padrão do PDF (Helvetica, WinAnsi): o texto passa por `pdfText`, que
 * troca o que a codificação não tem.
 */

import { formatTaxId } from "@rlpapp/shared/formatters";
import { formatMinute } from "@rlpapp/shared/rh/pontoDay";
import { PTRP_NAME, PTRP_VERSION } from "@rlpapp/shared/rh/repFiles";
import {
  describeContractual,
  describeTreatedPairs,
  describeWeekly,
  formatSheetDate,
  formatSheetDateTime,
  TIME_SHEET_STATUS_LABEL,
  timeSheetMonthLabel,
  treatmentNotes,
} from "@rlpapp/shared/rh/timeSheet";
import { formatDuration } from "@rlpapp/shared/rh/workSchedules";
import { WEEKDAY_SHORT_LABELS } from "@rlpapp/shared/rh/timeClockReminders";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { TimeSheetView } from "./timeClockSheet";

const PAGE: [number, number] = [841.89, 595.28];
const MARGIN = 32;
const BODY = 8;
const SMALL = 7;
const LINE = 11;
const INK = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.4, 0.4, 0.45);
const RULE = rgb(0.82, 0.82, 0.85);
const WARN = rgb(0.6, 0.3, 0);

const COLUMNS = [
  { key: "date", label: "Data", width: 54 },
  { key: "weekday", label: "Dia", width: 28 },
  { key: "contractual", label: "Horário contratual", width: 120 },
  { key: "original", label: "Marcações registradas (NSR)", width: 220 },
  { key: "treated", label: "Marcações tratadas", width: 170 },
  { key: "worked", label: "Jornada", width: 50 },
  { key: "status", label: "Situação", width: 136 },
] as const;
type ColumnKey = (typeof COLUMNS)[number]["key"];

/** Texto que as fontes padrão (WinAnsi) escrevem: o resto vira "?". */
export function pdfText(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[^ -~ -ÿ]/gu, "?");
}

/** Quebra o texto em linhas de até `width` pontos na fonte e tamanho dados. */
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = pdfText(text).split(" ").filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= width || !line) {
      line = next;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [""];
}

type Fonts = { regular: PDFFont; bold: PDFFont };

class Writer {
  page!: PDFPage;
  y = 0;
  pages: PDFPage[] = [];

  constructor(
    private readonly doc: PDFDocument,
    readonly fonts: Fonts,
    private readonly runningTitle: string
  ) {}

  newPage(withTableHeader: boolean) {
    this.page = this.doc.addPage(PAGE);
    this.pages.push(this.page);
    this.y = PAGE[1] - MARGIN;
    if (this.pages.length > 1) {
      this.text(this.runningTitle, MARGIN, SMALL, { color: MUTED });
      this.y -= LINE;
    }
    if (withTableHeader) this.tableHeader();
  }

  text(
    value: string,
    x: number,
    size: number,
    options: { bold?: boolean; color?: ReturnType<typeof rgb> } = {}
  ) {
    this.page.drawText(pdfText(value), {
      x,
      y: this.y - size,
      size,
      font: options.bold ? this.fonts.bold : this.fonts.regular,
      color: options.color ?? INK,
    });
  }

  rule() {
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: PAGE[0] - MARGIN, y: this.y },
      thickness: 0.5,
      color: RULE,
    });
  }

  tableHeader() {
    let x = MARGIN;
    for (const column of COLUMNS) {
      this.text(column.label, x + 2, BODY, { bold: true });
      x += column.width;
    }
    this.y -= LINE + 2;
    this.rule();
    this.y -= 3;
  }

  /** Garante espaço para `height`; senão, continua na página seguinte. */
  ensure(height: number) {
    if (this.y - height < MARGIN + 18) this.newPage(true);
  }
}

function columnX(key: ColumnKey): number {
  let x = MARGIN;
  for (const column of COLUMNS) {
    if (column.key === key) return x;
    x += column.width;
  }
  return x;
}

function columnWidth(key: ColumnKey): number {
  return COLUMNS.find((column) => column.key === key)!.width;
}

function headerBlock(writer: Writer, view: TimeSheetView, issuedAt: number) {
  const { sheet, employer, worker } = view;
  const field = (label: string, value: string, x: number) => {
    writer.text(`${label}:`, x, BODY, { bold: true });
    writer.text(value, x + writer.fonts.bold.widthOfTextAtSize(pdfText(`${label}: `), BODY), BODY);
  };
  writer.text("Espelho de Ponto Eletrônico", MARGIN, 14, { bold: true });
  const monthLabel = timeSheetMonthLabel(sheet.year, sheet.month);
  writer.text(
    monthLabel,
    PAGE[0] - MARGIN - writer.fonts.bold.widthOfTextAtSize(pdfText(monthLabel), 12),
    12,
    { bold: true }
  );
  writer.y -= 22;
  field("Período", `${formatSheetDate(sheet.from)} a ${formatSheetDate(sheet.to)}`, MARGIN);
  field("Emitido em", formatSheetDateTime(issuedAt), MARGIN + 260);
  writer.y -= LINE + 4;
  writer.rule();
  writer.y -= 5;

  writer.text("Empregador", MARGIN, BODY, { bold: true, color: MUTED });
  writer.y -= LINE;
  if (employer) {
    field("Nome", employer.name, MARGIN);
    field(employer.document.length === 14 ? "CNPJ" : "CPF", formatTaxId(employer.document) ?? "", MARGIN + 380);
    if (employer.cnoOrCaepf) {
      field(employer.cnoOrCaepf.length === 12 ? "CNO" : "CAEPF", employer.cnoOrCaepf, MARGIN + 560);
    }
  } else {
    writer.text("Identificação do empregador não informada", MARGIN, BODY, { color: WARN });
  }
  writer.y -= LINE + 4;

  writer.text("Trabalhador", MARGIN, BODY, { bold: true, color: MUTED });
  writer.y -= LINE;
  field("Nome", worker.name, MARGIN);
  field("CPF", formatTaxId(worker.cpf) ?? "não informado", MARGIN + 380);
  writer.y -= LINE;
  field("Admissão", worker.admissionDate ? formatSheetDate(worker.admissionDate) : "não informada", MARGIN);
  field("Cargo/função", worker.jobTitle ?? "não informado", MARGIN + 380);
  writer.y -= LINE + 4;

  writer.text("Horário e jornada contratual", MARGIN, BODY, { bold: true, color: MUTED });
  writer.y -= LINE;
  const schedule = [
    view.scheduleNames.length > 0 ? `${view.scheduleNames.join(", ")}: ` : "",
    describeWeekly(sheet.weekly),
  ].join("");
  for (const line of wrap(schedule, writer.fonts.regular, BODY, PAGE[0] - 2 * MARGIN)) {
    writer.text(line, MARGIN, BODY);
    writer.y -= LINE;
  }
  writer.y -= 6;
}

function dayRow(writer: Writer, day: TimeSheetView["sheet"]["days"][number]) {
  const { regular } = writer.fonts;
  const original = day.original.map((item) => `${formatMinute(item.minute)} (${item.nsr})`).join("  ");
  const cells: Record<ColumnKey, string[]> = {
    date: [formatSheetDate(day.date)],
    weekday: [WEEKDAY_SHORT_LABELS[day.weekday] ?? ""],
    contractual: wrap(describeContractual(day.contractual), regular, BODY, columnWidth("contractual") - 4),
    original: wrap(original, regular, BODY, columnWidth("original") - 4),
    treated: wrap(describeTreatedPairs(day.marks), regular, BODY, columnWidth("treated") - 4),
    worked: [day.workedMinutes > 0 ? formatDuration(day.workedMinutes) : ""],
    status: wrap(TIME_SHEET_STATUS_LABEL[day.status], regular, BODY, columnWidth("status") - 4),
  };
  const noteX = columnX("contractual");
  const notes = [...treatmentNotes(day), ...day.flags].flatMap((note) =>
    wrap(note, regular, SMALL, PAGE[0] - MARGIN - noteX - 4)
  );
  const lines = Math.max(...Object.values(cells).map((cell) => cell.length));
  const height = lines * LINE + notes.length * (SMALL + 2) + 4;
  writer.ensure(height);

  const top = writer.y;
  for (const column of COLUMNS) {
    writer.y = top;
    const pendingStatus = column.key === "status" && day.status === "pending";
    for (const line of cells[column.key]) {
      writer.text(line, columnX(column.key) + 2, BODY, {
        color: pendingStatus ? WARN : day.status === "future" ? MUTED : INK,
        bold: column.key === "worked",
      });
      writer.y -= LINE;
    }
  }
  writer.y = top - lines * LINE;
  for (const note of notes) {
    writer.text(note, noteX + 2, SMALL, { color: MUTED });
    writer.y -= SMALL + 2;
  }
  writer.y -= 2;
  writer.rule();
  writer.y -= 3;
}

function totalsBlock(writer: Writer, view: TimeSheetView) {
  const { totals } = view.sheet;
  writer.ensure(5 * LINE);
  writer.y -= 4;
  const items = [
    `Jornada realizada no mês: ${formatDuration(totals.workedMinutes)}`,
    `Jornada contratual no mês: ${formatDuration(totals.contractualMinutes)}`,
    `Dias trabalhados: ${totals.workedDays}`,
    `Dias pendentes: ${totals.pendingDays}`,
    `Sem marcação: ${totals.absentDays}`,
  ];
  let x = MARGIN;
  for (const item of items) {
    writer.text(item, x, BODY, { bold: true });
    x += writer.fonts.bold.widthOfTextAtSize(pdfText(item), BODY) + 18;
  }
  writer.y -= LINE + 4;
  const legend =
    "Marcações registradas: as feitas no aplicativo (REP-P), com o NSR. Marcações tratadas: entradas e saídas " +
    "em pares; * = horário incluído (informado pela pessoa e aprovado, ou incluído pelo RH). As desconsideradas e " +
    "as incluídas aparecem abaixo do dia com o motivo. A jornada soma os pares completos de entrada e saída, em horas de relógio.";
  for (const line of wrap(legend, writer.fonts.regular, SMALL, PAGE[0] - 2 * MARGIN)) {
    writer.ensure(SMALL + 2);
    writer.text(line, MARGIN, SMALL, { color: MUTED });
    writer.y -= SMALL + 2;
  }
}

function footers(writer: Writer, fonts: Fonts) {
  const total = writer.pages.length;
  writer.pages.forEach((page, index) => {
    const left = pdfText(`${PTRP_NAME} ${PTRP_VERSION} - programa de tratamento de registro de ponto`);
    const right = `Página ${index + 1} de ${total}`;
    page.drawText(left, { x: MARGIN, y: MARGIN - 12, size: SMALL, font: fonts.regular, color: MUTED });
    page.drawText(pdfText(right), {
      x: PAGE[0] - MARGIN - fonts.regular.widthOfTextAtSize(pdfText(right), SMALL),
      y: MARGIN - 12,
      size: SMALL,
      font: fonts.regular,
      color: MUTED,
    });
  });
}

/**
 * Bytes do PDF do espelho. `issuedAt` é a data de emissão (art. 84, III),
 * escrita no cabeçalho e nos metadados do arquivo.
 */
export async function renderTimeSheetPdf(
  view: TimeSheetView,
  options: { issuedAt: number }
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const issued = new Date(options.issuedAt);
  const period = timeSheetMonthLabel(view.sheet.year, view.sheet.month);
  doc.setTitle(pdfText(`Espelho de ponto - ${view.worker.name} - ${period}`));
  doc.setAuthor(pdfText(view.employer?.name ?? ""));
  doc.setSubject("Espelho de Ponto Eletrônico (Portaria MTP 671/2021, art. 84)");
  doc.setCreator(`${PTRP_NAME} ${PTRP_VERSION}`);
  doc.setProducer(`${PTRP_NAME} ${PTRP_VERSION}`);
  doc.setCreationDate(issued);
  doc.setModificationDate(issued);
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
  };
  const writer = new Writer(doc, fonts, `Espelho de ponto - ${view.worker.name} - ${period}`);
  writer.newPage(false);
  headerBlock(writer, view, options.issuedAt);
  writer.tableHeader();
  for (const day of view.sheet.days) dayRow(writer, day);
  totalsBlock(writer, view);
  footers(writer, fonts);
  return await doc.save();
}
