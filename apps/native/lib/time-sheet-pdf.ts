/**
 * PDFs do ponto no app: o servidor monta e assina o arquivo (espelho em
 * `timeClockSheet.sheetPdf`, comprovante em `timeClockSigning.receiptPdf`) e o
 * app grava no cache e abre o "Compartilhar" do sistema (salvar, mandar por
 * WhatsApp, imprimir). Só `expo-file-system` e `expo-sharing`, que o app já
 * tem: não precisa de build nativo novo.
 */
import { Directory, File, Paths } from "expo-file-system";

import { openPdf } from "@/lib/field-documents";

async function sharePdf(bytes: ArrayBuffer, fileName: string, folder: string, title: string): Promise<void> {
  const dir = new Directory(Paths.cache, folder);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, fileName);
  if (file.exists) file.delete();
  file.create();
  file.write(new Uint8Array(bytes));
  await openPdf(file, title);
}

export async function shareTimeSheetPdf(bytes: ArrayBuffer, fileName: string): Promise<void> {
  await sharePdf(bytes, fileName, "espelho-ponto", "Espelho de ponto");
}

/** Comprovante de Registro de Ponto do Trabalhador (PDF assinado em PAdES). */
export async function sharePunchReceiptPdf(bytes: ArrayBuffer, fileName: string): Promise<void> {
  await sharePdf(bytes, fileName, "comprovantes-ponto", "Comprovante de ponto");
}
