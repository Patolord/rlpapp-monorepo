/**
 * AFD (Arquivo Fonte de Dados) do REP-P, leiaute "004" publicado no gov.br
 * (Portaria MTP nº 671/2021, art. 81 e Anexo IX): registros de largura fixa,
 * em ordem de NSR, um por linha.
 *
 * O REP-P grava na ARP (Armazenamento de Registro de Ponto), numa só
 * sequência de NSR por estabelecimento, começando em 1:
 * - "2": inclusão ou alteração da identificação do empregador;
 * - "4": ajuste do relógio (o relógio é o do servidor, então este REP não o
 *   grava; o leiaute fica aqui para o arquivo ficar completo);
 * - "5": inclusão, alteração ou exclusão de empregado;
 * - "6": eventos sensíveis ("02", "07" e "08" valem para o REP-P);
 * - "7": marcação de ponto, com o hash SHA-256 encadeado ao do registro "7"
 *   anterior.
 * Os tipos "2" a "5" levam CRC-16/KERMIT; o "6" não tem CRC e o "7" tem o hash.
 */

import { sha256Hex } from "../sha256";
import {
  crc16Kermit,
  fixed,
  isValidCpf,
  joinRecords,
  onlyDigits,
  REP_SIGNATURE_LINE,
  repDateTime,
  taxIdType,
  zeroPad,
  type RepDeveloper,
  type RepEmployer,
} from "./repFiles";

export const AFD_LAYOUT_VERSION = "004";

/** Coletor da marcação no AFD: "01" = aplicativo mobile. */
export const AFD_COLLECTOR_MOBILE = "01";

/** Tipos de registro que o AFD conta no trailer. */
export const AFD_RECORD_TYPES = ["2", "3", "4", "5", "6", "7"] as const;
export type AfdRecordType = (typeof AFD_RECORD_TYPES)[number];

/** Tamanho de cada registro, pela tabela do leiaute. */
export const AFD_RECORD_LENGTH = {
  "1": 302,
  "2": 331,
  "4": 73,
  "5": 118,
  "6": 36,
  "7": 137,
  "9": 64,
} as const;

export function afdFileName(employer: RepEmployer): string {
  return `AFD${onlyDigits(employer.inpiNumber)}${onlyDigits(employer.document)}REP_P.txt`;
}

function withCrc(record: string): string {
  return record + crc16Kermit(record);
}

/**
 * CPF num campo numérico, com zeros à esquerda. `null` vira zeros: o
 * responsável sem CPF cadastrado no ponto, ou a marcação de quem ainda não
 * tinha CPF (ela é gravada mesmo assim, art. 74 da CLT).
 */
export function afdCpf(cpf: string | null, width: number): string {
  if (cpf === null) return "0".repeat(width);
  if (!isValidCpf(cpf)) throw new Error("CPF inválido no AFD");
  return zeroPad(cpf, width);
}

/** CNO ou CAEPF (14 posições numéricas) ou espaços, quando não existe. */
function cnoField(value: string | null): string {
  const digits = onlyDigits(value);
  return digits ? zeroPad(digits, 14) : fixed("", 14);
}

/** Registro "1" (cabeçalho), 302 caracteres. */
export function afdHeader(input: {
  employer: RepEmployer;
  developer: RepDeveloper;
  from: string;
  to: string;
  generatedAt: number;
}): string {
  const { employer, developer } = input;
  return withCrc(
    "000000000" +
      "1" +
      taxIdType(employer.document) +
      fixed(onlyDigits(employer.document), 14) +
      cnoField(employer.cnoOrCaepf) +
      fixed(employer.name, 150) +
      fixed(onlyDigits(employer.inpiNumber), 17) +
      input.from +
      input.to +
      repDateTime(input.generatedAt) +
      AFD_LAYOUT_VERSION +
      taxIdType(developer.document) +
      fixed(onlyDigits(developer.document), 14) +
      fixed("", 30)
  );
}

// ---------------------------------------------------------------------------
// Registro "2": identificação do empregador
// ---------------------------------------------------------------------------

export type AfdEmployerEvent = {
  nsr: number;
  recordedAt: number;
  /** CPF de quem incluiu ou alterou (só dígitos); `null` = sem CPF no ponto. */
  responsibleCpf: string | null;
  /** CNPJ ou CPF do empregador, só dígitos. */
  document: string;
  cnoOrCaepf: string | null;
  name: string;
  serviceLocation: string | null;
};

/** Registro "2" (inclusão ou alteração da identificação da empresa), 331 caracteres. */
export function afdEmployerRecord(event: AfdEmployerEvent): string {
  return withCrc(
    zeroPad(event.nsr, 9) +
      "2" +
      repDateTime(event.recordedAt) +
      afdCpf(event.responsibleCpf, 14) +
      taxIdType(event.document) +
      fixed(onlyDigits(event.document), 14) +
      cnoField(event.cnoOrCaepf) +
      fixed(event.name, 150) +
      fixed(event.serviceLocation ?? "", 100)
  );
}

// ---------------------------------------------------------------------------
// Registro "4": ajuste do relógio
// ---------------------------------------------------------------------------

/** Registro "4" (ajuste do relógio), 73 caracteres. */
export function afdClockAdjustmentRecord(event: {
  nsr: number;
  before: number;
  after: number;
  responsibleCpf: string | null;
}): string {
  return withCrc(
    zeroPad(event.nsr, 9) +
      "4" +
      repDateTime(event.before) +
      repDateTime(event.after) +
      afdCpf(event.responsibleCpf, 11)
  );
}

// ---------------------------------------------------------------------------
// Registro "5": empregado
// ---------------------------------------------------------------------------

/** "I": inclusão, "A": alteração, "E": exclusão. */
export type AfdEmployeeOperation = "I" | "A" | "E";

export const AFD_EMPLOYEE_OPERATION_LABELS: Record<AfdEmployeeOperation, string> = {
  I: "Inclusão de empregado",
  A: "Alteração de empregado",
  E: "Exclusão de empregado",
};

export type AfdEmployeeEvent = {
  nsr: number;
  recordedAt: number;
  operation: AfdEmployeeOperation;
  cpf: string;
  name: string;
  responsibleCpf: string | null;
};

/** Registro "5" (inclusão, alteração ou exclusão de empregado), 118 caracteres. */
export function afdEmployeeRecord(event: AfdEmployeeEvent): string {
  return withCrc(
    zeroPad(event.nsr, 9) +
      "5" +
      repDateTime(event.recordedAt) +
      event.operation +
      afdCpf(event.cpf, 12) +
      fixed(event.name, 52) +
      // Demais dados de identificação: o REP-P identifica pelo CPF (login no app).
      fixed("", 4) +
      afdCpf(event.responsibleCpf, 11)
  );
}

// ---------------------------------------------------------------------------
// Registro "6": eventos sensíveis
// ---------------------------------------------------------------------------

/** Códigos de evento sensível que valem para o REP-P. */
export const AFD_SENSITIVE_EVENTS = ["02", "07", "08"] as const;
export type AfdSensitiveEvent = (typeof AFD_SENSITIVE_EVENTS)[number];

export const AFD_SENSITIVE_EVENT_LABELS: Record<AfdSensitiveEvent, string> = {
  "02": "Retorno de energia",
  "07": "Disponibilidade de serviço",
  "08": "Indisponibilidade de serviço",
};

/** Registro "6" (evento sensível), 36 caracteres, sem CRC. */
export function afdSensitiveEventRecord(event: {
  nsr: number;
  recordedAt: number;
  code: AfdSensitiveEvent;
}): string {
  return zeroPad(event.nsr, 9) + "6" + repDateTime(event.recordedAt) + event.code;
}

// ---------------------------------------------------------------------------
// Registro "7": marcação
// ---------------------------------------------------------------------------

export type AfdPunch = {
  nsr: number;
  /** Horário da marcação. */
  punchedAt: number;
  /** Só dígitos (11); `null` = a pessoa não tinha CPF ao marcar (zeros no arquivo). */
  cpf: string | null;
  /** Quando o servidor gravou a marcação. */
  recordedAt: number;
  offline: boolean;
};

/** Campos 1 a 7 do registro "7" (73 caracteres): a parte que entra no hash. */
export function afdPunchFields(punch: AfdPunch): string {
  return (
    zeroPad(punch.nsr, 9) +
    "7" +
    repDateTime(punch.punchedAt) +
    afdCpf(punch.cpf, 12) +
    repDateTime(punch.recordedAt) +
    AFD_COLLECTOR_MOBILE +
    (punch.offline ? "1" : "0")
  );
}

/**
 * Hash do registro "7" (campo 8): SHA-256 dos campos 1 a 7, como saem no
 * arquivo, seguidos do hash do registro "7" anterior (vazio no primeiro), em
 * hexadecimal minúsculo. É o hash do comprovante.
 */
export function afdPunchHash(fields: string, previousHash: string): string {
  return sha256Hex(fields + previousHash);
}

/** Registro "7" completo (137 caracteres). */
export function afdPunchRecord(punch: AfdPunch, hash: string): string {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("Hash inválido no registro 7 do AFD");
  return afdPunchFields(punch) + hash;
}

// ---------------------------------------------------------------------------
// Arquivo
// ---------------------------------------------------------------------------

/** Tipo de um registro pronto (10º caractere). */
export function afdRecordType(record: string): string {
  return record.charAt(9);
}

/** Registro "9" (trailer): quantos registros de cada tipo há no arquivo. */
export function afdTrailer(counts: Partial<Record<AfdRecordType, number>>): string {
  return (
    "999999999" + AFD_RECORD_TYPES.map((recordType) => zeroPad(counts[recordType] ?? 0, 9)).join("") + "9"
  );
}

/** Quantos registros de cada tipo há numa lista de registros prontos. */
export function countAfdRecords(records: string[]): Record<AfdRecordType, number> {
  const counts = Object.fromEntries(AFD_RECORD_TYPES.map((recordType) => [recordType, 0])) as Record<
    AfdRecordType,
    number
  >;
  for (const record of records) {
    const recordType = afdRecordType(record) as AfdRecordType;
    if (recordType in counts) counts[recordType] += 1;
  }
  return counts;
}

export function buildAfd(input: {
  employer: RepEmployer;
  developer: RepDeveloper;
  from: string;
  to: string;
  generatedAt: number;
  /** Registros "2" a "7" já prontos, em ordem de NSR. */
  records: string[];
}): string {
  return joinRecords([
    afdHeader(input),
    ...input.records,
    afdTrailer(countAfdRecords(input.records)),
    REP_SIGNATURE_LINE,
  ]);
}
