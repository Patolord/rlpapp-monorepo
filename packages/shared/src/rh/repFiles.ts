/**
 * Arquivos fiscais do ponto (Portaria MTE nº 671/2021, hoje na Portaria
 * Consolidada MTE nº 1/2025): o AFD (Arquivo Fonte de Dados, leiaute "004",
 * registros de largura fixa) e o AEJ (Arquivo Eletrônico de Jornada, leiaute
 * "002", campos separados por "|"). Os dois são texto ISO 8859-1 com linhas
 * terminadas em CR LF e saem sem assinatura: a assinatura CAdES (.p7s) com o
 * certificado ICP-Brasil do desenvolvedor é feita fora do app.
 *
 * Só funções puras: o backend monta os registros de marcação (precisa da
 * cadeia inteira de NSR) e o web junta o arquivo e baixa.
 */

import type { PunchRole, WorkSchedule } from "./pontoDay";

export const AFD_LAYOUT_VERSION = "004";
export const AEJ_LAYOUT_VERSION = "002";

/** Última linha dos dois arquivos no REP-P (a assinatura vai no .p7s). */
export const REP_SIGNATURE_LINE = "ASSINATURA_DIGITAL_EM_ARQUIVO_P7S".padEnd(100, " ");

/** Identificação do programa (registro "08" do AEJ). */
export const PTRP_NAME = "RLP App - Ponto";
export const PTRP_VERSION = "1.0";

/** Coletor da marcação no AFD: "01" = aplicativo mobile. */
export const AFD_COLLECTOR_MOBILE = "01";

// ---------------------------------------------------------------------------
// CPF / CNPJ
// ---------------------------------------------------------------------------

export function onlyDigits(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

export function isValidCpf(value: string): boolean {
  const digits = onlyDigits(value);
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;
  const check = (length: number) => {
    let sum = 0;
    for (let i = 0; i < length; i += 1) sum += Number(digits[i]) * (length + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return check(9) === Number(digits[9]) && check(10) === Number(digits[10]);
}

export function isValidCnpj(value: string): boolean {
  const digits = onlyDigits(value);
  if (digits.length !== 14 || /^(\d)\1{13}$/.test(digits)) return false;
  const check = (length: number) => {
    const weights = length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((acc, weight, i) => acc + Number(digits[i]) * weight, 0);
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return check(12) === Number(digits[12]) && check(13) === Number(digits[13]);
}

/** "1" = CNPJ, "2" = CPF (pelo número de dígitos). */
export function taxIdType(document: string): "1" | "2" {
  return onlyDigits(document).length === 14 ? "1" : "2";
}

// ---------------------------------------------------------------------------
// Campos
// ---------------------------------------------------------------------------

/**
 * Texto em ISO 8859-1 sem quebras de linha nem "|": acentos comuns ficam,
 * o que não existe no Latin-1 vira "?".
 */
export function latin1Text(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\r\n\t|]+/g, " ")
    .replace(/[^\u0020-\u007e\u00a0-\u00ff]/gu, "?")
    .replace(/ {2,}/g, " ")
    .trim();
}

/** Campo de largura fixa: começa pela esquerda e completa com espaços. */
export function fixed(text: string, width: number): string {
  return latin1Text(text).slice(0, width).padEnd(width, " ");
}

/** Campo numérico de largura fixa, com zeros à esquerda. */
export function zeroPad(value: string | number, width: number): string {
  const digits = onlyDigits(String(value));
  if (digits.length > width) throw new Error(`Número maior que o campo (${width}): ${value}`);
  return digits.padStart(width, "0");
}

/** Brasília não tem horário de verão desde 2019: o fuso é sempre -03:00. */
const BRT_OFFSET_MS = -3 * 60 * 60 * 1000;

/** Data e hora "AAAA-MM-ddThh:mm:00-0300" (segundos sempre zerados). */
export function repDateTime(ms: number): string {
  const brt = new Date(ms + BRT_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${brt.getUTCFullYear()}-${pad(brt.getUTCMonth() + 1)}-${pad(brt.getUTCDate())}` +
    `T${pad(brt.getUTCHours())}:${pad(brt.getUTCMinutes())}:00-0300`
  );
}

/** Instante (ms) de um dia "YYYY-MM-DD" e minuto do dia em Brasília. */
export function brtInstant(date: string, minute: number): number {
  const [year, month, day] = date.split("-").map(Number);
  return Date.UTC(year!, month! - 1, day!, 0, minute) - BRT_OFFSET_MS;
}

/** Hora "hhmm" de um minuto do dia. */
function hhmm(minute: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(minute / 60))}${pad(minute % 60)}`;
}

/** CRC-16/KERMIT ("123456789" → "2189"), 4 dígitos hexadecimais. */
export function crc16Kermit(text: string): string {
  let crc = 0;
  for (let i = 0; i < text.length; i += 1) {
    crc ^= text.charCodeAt(i) & 0xff;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0x8408 : crc >>> 1;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** Junta os registros: cada linha termina em CR LF, inclusive a última. */
export function joinRecords(lines: string[]): string {
  return lines.map((line) => `${line}\r\n`).join("");
}

/** Bytes ISO 8859-1 do arquivo (os textos já passaram por `latin1Text`). */
export function encodeLatin1(text: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    bytes[i] = code <= 0xff ? code : 0x3f;
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// Identificação
// ---------------------------------------------------------------------------

export type RepEmployer = {
  /** CNPJ ou CPF, só dígitos. */
  document: string;
  name: string;
  /** CNO (12 dígitos) ou CAEPF (14 dígitos), quando existir. */
  cnoOrCaepf: string | null;
  /** Número de registro do programa no INPI; sem ele o arquivo não é oficial. */
  inpiNumber: string | null;
};

export type RepDeveloper = {
  document: string;
  name: string;
  email: string;
};

/** Identificação como fica gravada nas configurações do ponto. */
export type StoredRepIdentity = {
  employerDocument: string | null;
  employerName: string | null;
  cnoOrCaepf: string | null;
  inpiNumber: string | null;
  developerDocument: string | null;
  developerName: string | null;
  developerEmail: string | null;
};

/**
 * Empregador e desenvolvedor prontos para os arquivos (sem desenvolvedor
 * próprio, é o empregador), com o que falta para gerar (`blocking`) e para o
 * arquivo valer como oficial (`unofficial`).
 */
export function resolveRepIdentity(stored: StoredRepIdentity | null): {
  employer: RepEmployer | null;
  developer: RepDeveloper | null;
  /** Impede os dois arquivos. */
  blocking: string[];
  /** Impede só o AEJ (o e-mail do desenvolvedor sai no registro "08"). */
  aejBlocking: string[];
  unofficial: string[];
} {
  const blocking: string[] = [];
  const aejBlocking: string[] = [];
  const unofficial: string[] = [];
  const employerDocument = onlyDigits(stored?.employerDocument);
  const employerName = stored?.employerName?.trim() ?? "";
  if (!employerDocument || !employerName) {
    blocking.push("Informe o CNPJ e a razão social do empregador em Configurar.");
  }
  const developerEmail = stored?.developerEmail?.trim() ?? "";
  if (!developerEmail) aejBlocking.push("Para o AEJ, informe o e-mail do desenvolvedor do programa em Configurar.");
  const inpiNumber = onlyDigits(stored?.inpiNumber);
  if (!inpiNumber) unofficial.push("Sem o número de registro do programa no INPI.");
  unofficial.push(
    "O fabricante ou desenvolvedor do REP assina o AFD e o desenvolvedor do programa de tratamento de ponto assina o AEJ. Cada responsável usa seu certificado ICP-Brasil e gera a assinatura em arquivo separado (.p7s)."
  );
  if (!employerDocument || !employerName) {
    return { employer: null, developer: null, blocking, aejBlocking, unofficial };
  }
  const employer: RepEmployer = {
    document: employerDocument,
    name: employerName,
    cnoOrCaepf: onlyDigits(stored?.cnoOrCaepf) || null,
    inpiNumber: inpiNumber || null,
  };
  const developer: RepDeveloper = {
    document: onlyDigits(stored?.developerDocument) || employerDocument,
    name: stored?.developerName?.trim() || employerName,
    email: developerEmail,
  };
  return { employer, developer, blocking, aejBlocking, unofficial };
}

// ---------------------------------------------------------------------------
// AFD
// ---------------------------------------------------------------------------

export function afdFileName(employer: RepEmployer): string {
  return `AFD${onlyDigits(employer.inpiNumber)}${onlyDigits(employer.document)}REP_P.txt`;
}

function withCrc(record: string): string {
  return record + crc16Kermit(record);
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
  const cnoOrCaepf = onlyDigits(employer.cnoOrCaepf);
  return withCrc(
    "000000000" +
      "1" +
      taxIdType(employer.document) +
      fixed(onlyDigits(employer.document), 14) +
      (cnoOrCaepf ? zeroPad(cnoOrCaepf, 14) : fixed("", 14)) +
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

export type AfdPunch = {
  nsr: number;
  /** Horário da marcação. */
  punchedAt: number;
  /** Só dígitos (11). */
  cpf: string;
  /** Quando o servidor gravou a marcação. */
  recordedAt: number;
  offline: boolean;
};

/** Campos 1 a 7 do registro "7" (73 caracteres): a parte que entra no hash. */
export function afdPunchFields(punch: AfdPunch): string {
  if (!isValidCpf(punch.cpf)) throw new Error("CPF inválido na marcação do AFD");
  return (
    zeroPad(punch.nsr, 9) +
    "7" +
    repDateTime(punch.punchedAt) +
    zeroPad(punch.cpf, 12) +
    repDateTime(punch.recordedAt) +
    AFD_COLLECTOR_MOBILE +
    (punch.offline ? "1" : "0")
  );
}

/**
 * Texto do hash do registro "7": campos 1 a 7 seguidos do hash do registro
 * "7" anterior (vazio no primeiro). O SHA-256 fica com quem chama.
 */
export function afdPunchHashInput(fields: string, previousHash: string): string {
  return fields + previousHash;
}

/** Registro "9" (trailer). Este REP-P só grava registros do tipo "7". */
export function afdTrailer(counts: { punches: number }): string {
  return (
    "999999999" +
    zeroPad(0, 9) + // tipo 2
    zeroPad(0, 9) + // tipo 3
    zeroPad(0, 9) + // tipo 4
    zeroPad(0, 9) + // tipo 5
    zeroPad(0, 9) + // tipo 6
    zeroPad(counts.punches, 9) +
    "9"
  );
}

export function buildAfd(input: {
  employer: RepEmployer;
  developer: RepDeveloper;
  from: string;
  to: string;
  generatedAt: number;
  /** Registros "7" já prontos, em ordem de NSR. */
  punchRecords: string[];
}): string {
  return joinRecords([
    afdHeader(input),
    ...input.punchRecords,
    afdTrailer({ punches: input.punchRecords.length }),
    REP_SIGNATURE_LINE,
  ]);
}

// ---------------------------------------------------------------------------
// AEJ
// ---------------------------------------------------------------------------

export type AejMarkKind = "E" | "S" | "D";

export type AejDayItem = {
  at: number;
  role: PunchRole;
  /** Horário informado (incluído manualmente), não marcado no app. */
  informed: boolean;
  /** Motivo da inclusão ou da desconsideração. */
  reason: string | null;
};

export type AejMark = {
  at: number;
  kind: AejMarkKind;
  seq: number;
  informed: boolean;
  /** Só na primeira entrada do dia. */
  scheduleCode: string | null;
  reason: string | null;
};

const ENTRY_ROLES: ReadonlySet<PunchRole> = new Set(["entrada", "almoco_retorno", "entrada_extra"]);
const EXIT_ROLES: ReadonlySet<PunchRole> = new Set(["almoco_saida", "saida", "saida_extra"]);

/**
 * Marcações de um dia no AEJ: entrada abre um par, saída fecha o par aberto,
 * repetida e desconsiderada saem como "D" com o motivo.
 */
export function aejDayMarks(items: AejDayItem[], scheduleCode: string): AejMark[] {
  const sorted = [...items].sort((a, b) => a.at - b.at);
  const marks: AejMark[] = [];
  let seq = 0;
  // O código do horário vai na primeira entrada, mesmo depois de uma saída sem par.
  let entrySeen = false;
  for (const item of sorted) {
    let kind: AejMarkKind;
    // Um motivo que vira texto vazio no arquivo (só "|", por exemplo) cai no padrão.
    let reason = item.reason && latin1Text(item.reason) ? item.reason : null;
    if (ENTRY_ROLES.has(item.role)) {
      kind = "E";
      seq += 1;
    } else if (EXIT_ROLES.has(item.role)) {
      kind = "S";
      if (seq === 0) seq = 1;
    } else {
      kind = "D";
      reason =
        reason ?? (item.role === "repetida" ? "Marcação repetida" : "Marcação desconsiderada pelo RH");
    }
    if (item.informed && !reason) reason = "Horário informado e aprovado pelo RH";
    marks.push({
      at: item.at,
      kind,
      seq: Math.max(seq, 1),
      informed: item.informed,
      scheduleCode: kind === "E" && !entrySeen ? scheduleCode : null,
      reason: kind === "D" || item.informed ? reason : null,
    });
    if (kind === "E") entrySeen = true;
  }
  return marks;
}

/**
 * Horário contratual a partir da jornada: o almoço (de horário livre na
 * faixa) é posto no meio da faixa.
 */
export function contractualHours(schedule: WorkSchedule): {
  durationMinutes: number;
  pairs: Array<[number, number]>;
} {
  const work = schedule.endMinute - schedule.startMinute;
  if (schedule.lunchMinutes <= 0) {
    return { durationMinutes: work, pairs: [[schedule.startMinute, schedule.endMinute]] };
  }
  const window = schedule.lunchWindowEndMinute - schedule.lunchWindowStartMinute;
  const lunchStart =
    schedule.lunchWindowStartMinute + Math.max(0, Math.floor((window - schedule.lunchMinutes) / 2));
  const lunchEnd = lunchStart + schedule.lunchMinutes;
  return {
    durationMinutes: work - schedule.lunchMinutes,
    pairs: [
      [schedule.startMinute, lunchStart],
      [lunchEnd, schedule.endMinute],
    ],
  };
}

/**
 * Chave do horário contratual de uma jornada: jornadas com o mesmo horário
 * contratual (duração e pares de entrada e saída) dividem um código só.
 */
export function scheduleKey(schedule: WorkSchedule): string {
  const hours = contractualHours(schedule);
  return [hours.durationMinutes, ...hours.pairs.flat()].join("-");
}

export type AejPerson = {
  cpf: string;
  name: string;
  marks: AejMark[];
};

/** Datas de `from` a `to` em trechos de até `days` dias (o AEJ do mês é lido por semana). */
export function splitPeriod(from: string, to: string, days: number): Array<{ from: string; to: string }> {
  const dayMs = 86_400_000;
  const end = Date.parse(`${to}T00:00:00Z`);
  const parts: Array<{ from: string; to: string }> = [];
  for (let start = Date.parse(`${from}T00:00:00Z`); start <= end; start += days * dayMs) {
    const last = Math.min(start + (days - 1) * dayMs, end);
    parts.push({
      from: new Date(start).toISOString().slice(0, 10),
      to: new Date(last).toISOString().slice(0, 10),
    });
  }
  return parts;
}

/** Um trecho do AEJ como o backend devolve. */
export type AejChunk<UserId extends string = string> = {
  schedules: Array<{ code: string; schedule: WorkSchedule }>;
  people: Array<{ userId: UserId; name: string; cpf: string | null; marks: AejMark[] }>;
  missingCpf: Array<{ userId: UserId; personName: string }>;
};

/**
 * Junta trechos consecutivos do AEJ num só: cada vínculo (pessoa e CPF) aparece
 * uma vez, com as marcações na ordem, e cada jornada ganha um código só.
 */
export function mergeAejChunks<UserId extends string>(chunks: AejChunk<UserId>[]): AejChunk<UserId> {
  const schedules = new Map<string, { code: string; schedule: WorkSchedule }>();
  const people = new Map<string, AejChunk<UserId>["people"][number]>();
  const missing = new Map<UserId, string>();
  for (const chunk of chunks) {
    const codes = new Map<string, string>();
    for (const { code, schedule } of chunk.schedules) {
      const key = scheduleKey(schedule);
      let entry = schedules.get(key);
      if (!entry) schedules.set(key, (entry = { code: `J${schedules.size + 1}`, schedule }));
      codes.set(code, entry.code);
    }
    for (const person of chunk.people) {
      const key = `${person.userId}|${person.cpf ?? ""}`;
      let merged = people.get(key);
      if (!merged) people.set(key, (merged = { ...person, marks: [] }));
      for (const mark of person.marks) {
        merged.marks.push({
          ...mark,
          scheduleCode: mark.scheduleCode === null ? null : (codes.get(mark.scheduleCode) ?? mark.scheduleCode),
        });
      }
    }
    for (const { userId, personName } of chunk.missingCpf) missing.set(userId, personName);
  }
  const byName = (a: string, b: string) => a.localeCompare(b, "pt-BR");
  return {
    schedules: [...schedules.values()],
    people: [...people.values()].sort((a, b) => byName(a.name, b.name)),
    missingCpf: [...missing]
      .map(([userId, personName]) => ({ userId, personName }))
      .sort((a, b) => byName(a.personName, b.personName)),
  };
}

export function aejFileName(employer: RepEmployer, from: string, to: string): string {
  return `AEJ_${onlyDigits(employer.document)}_${from}_${to}.txt`;
}

export function buildAej(input: {
  employer: RepEmployer;
  developer: RepDeveloper;
  from: string;
  to: string;
  generatedAt: number;
  /** Horários contratuais pelo código usado nas marcações. */
  schedules: Array<{ code: string; schedule: WorkSchedule }>;
  people: AejPerson[];
}): string {
  const { employer, developer } = input;
  const row = (...fields: Array<string | number>) => fields.map(String).join("|");
  const cnoOrCaepf = onlyDigits(employer.cnoOrCaepf);
  const lines: string[] = [];
  const counts = { "01": 0, "02": 0, "03": 0, "04": 0, "05": 0, "06": 0, "07": 0, "08": 0 };

  lines.push(
    row(
      "01",
      taxIdType(employer.document),
      onlyDigits(employer.document),
      cnoOrCaepf.length === 14 ? cnoOrCaepf : "",
      cnoOrCaepf.length === 12 ? cnoOrCaepf : "",
      latin1Text(employer.name).slice(0, 150),
      input.from,
      input.to,
      repDateTime(input.generatedAt),
      AEJ_LAYOUT_VERSION
    )
  );
  counts["01"] += 1;

  // Um REP só: este app (REP-P).
  lines.push(row("02", 1, 3, onlyDigits(employer.inpiNumber)));
  counts["02"] += 1;

  input.people.forEach((person, index) => {
    lines.push(row("03", index + 1, zeroPad(person.cpf, 11), latin1Text(person.name).slice(0, 150)));
    counts["03"] += 1;
  });

  for (const { code, schedule } of input.schedules) {
    const hours = contractualHours(schedule);
    lines.push(
      row(
        "04",
        latin1Text(code).slice(0, 30),
        hours.durationMinutes,
        ...hours.pairs.flatMap(([start, end]) => [hhmm(start), hhmm(end)])
      )
    );
    counts["04"] += 1;
  }

  input.people.forEach((person, index) => {
    for (const mark of person.marks) {
      lines.push(
        row(
          "05",
          index + 1,
          repDateTime(mark.at),
          mark.informed ? "" : 1,
          mark.kind,
          mark.seq,
          mark.informed ? "I" : "O",
          mark.scheduleCode ?? "",
          mark.reason ? latin1Text(mark.reason).slice(0, 150) : ""
        )
      );
      counts["05"] += 1;
    }
  });

  lines.push(
    row(
      "08",
      PTRP_NAME,
      PTRP_VERSION,
      taxIdType(developer.document),
      onlyDigits(developer.document),
      latin1Text(developer.name).slice(0, 150),
      latin1Text(developer.email).slice(0, 50)
    )
  );
  counts["08"] += 1;

  lines.push(row("99", ...Object.values(counts)));
  lines.push(REP_SIGNATURE_LINE);
  return joinRecords(lines);
}
