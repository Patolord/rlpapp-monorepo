/**
 * `@upcraft/ponto/signing`: as saídas assinadas do REP-P (comprovante, AFD,
 * AEJ e espelho). Só roda em Node (`"use node"` no arquivo do app que chama):
 * usa o `node:crypto` para a chave do certificado ICP-Brasil.
 */

export {
  afdFile,
  aejFile,
  certificateStatus,
  receiptPdf,
  timeSheetPdf,
  type AfdPage,
  type FilesReader,
  type MissingCpf,
  type SignedFile,
  type SignedPdf,
  type SigningEnv,
} from "./files";
