/**
 * Espelho de ponto em PDF no app: o servidor monta o arquivo
 * (`timeClockSheet.sheetPdf`) e o app grava no cache e abre o "Compartilhar"
 * do sistema (salvar, mandar por WhatsApp, imprimir). Só `expo-file-system` e
 * `expo-sharing`, que o app já tem: não precisa de build nativo novo.
 */
import { Directory, File, Paths } from "expo-file-system";

import { openPdf } from "@/lib/field-documents";

export async function shareTimeSheetPdf(bytes: ArrayBuffer, fileName: string): Promise<void> {
  const dir = new Directory(Paths.cache, "espelho-ponto");
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, fileName);
  if (file.exists) file.delete();
  file.create();
  file.write(new Uint8Array(bytes));
  await openPdf(file, "Espelho de ponto");
}
