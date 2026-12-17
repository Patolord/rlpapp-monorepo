/**
 * Comprovante de Registro de Ponto do Trabalhador (Portaria MTP nº 671/2021,
 * arts. 79 e 80) emitido pelo REP-P a cada marcação.
 *
 * O backend junta os dados de uma marcação (`PunchReceiptData`); aqui ficam
 * a ordem, os rótulos e o texto do comprovante, iguais no app e no painel. O
 * PDF assinado (PAdES, com o certificado ICP-Brasil do desenvolvedor) é
 * montado no servidor com estas mesmas linhas (`punchReceiptRows`), para o
 * documento assinado dizer o mesmo que a tela.
 */

import { onlyDigits, repDateTime } from "./repFiles";

export const PUNCH_RECEIPT_TITLE = "Comprovante de Registro de Ponto do Trabalhador";

/** Fuso de todas as marcações (Brasília, sem horário de verão desde 2019). */
export const PUNCH_RECEIPT_TIME_ZONE = "-03:00";

/** O que o comprovante mostra de uma marcação (incisos I a VIII do art. 79). */
export type PunchReceiptData = {
  /** II: Número Sequencial de Registro. */
  nsr: number;
  /** III: empregador como estava na marcação (último registro "2" antes dela). */
  employerName: string | null;
  /** CNPJ ou CPF, só dígitos. */
  employerDocument: string | null;
  /** CNO ou CAEPF, só dígitos, quando existe. */
  employerCnoOrCaepf: string | null;
  /** IV: a obra da cerca em que a marcação foi feita ou o local do estabelecimento. */
  serviceLocation: string | null;
  /** V: trabalhador. */
  employeeName: string;
  /** CPF gravado com a marcação, só dígitos (`null` = a pessoa ainda não tinha CPF). */
  employeeCpf: string | null;
  /** VI: data e hora da marcação (instante em ms). */
  punchedAt: number;
  /** VII: registro do programa no INPI. */
  inpiNumber: string | null;
  /** VIII: hash SHA-256 do registro "7" do AFD (`null` = ainda não calculado). */
  hash: string | null;
};

export type PunchReceiptRow = {
  key:
    | "nsr"
    | "employer"
    | "employerDocument"
    | "employerCnoOrCaepf"
    | "serviceLocation"
    | "employee"
    | "employeeCpf"
    | "punchedAt"
    | "inpiNumber"
    | "hash";
  label: string;
  value: string;
};

const MISSING = "Não informado";

function formatDocument(value: string | null): string | null {
  const digits = onlyDigits(value);
  if (digits.length === 11) return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  if (digits.length === 14) return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  return digits || null;
}

/** "10/03/2026 07:02 (UTC-03:00)": a mesma hora do AFD (segundos zerados). */
export function punchReceiptDateTime(punchedAt: number): string {
  const iso = repDateTime(punchedAt);
  const [date, time] = iso.split("T") as [string, string];
  const [year, month, day] = date.split("-");
  return `${day}/${month}/${year} ${time.slice(0, 5)} (UTC${PUNCH_RECEIPT_TIME_ZONE})`;
}

/** Linhas do comprovante, na ordem do art. 79 (o título vem à parte). */
export function punchReceiptRows(data: PunchReceiptData): PunchReceiptRow[] {
  const documentDigits = onlyDigits(data.employerDocument);
  const rows: PunchReceiptRow[] = [
    { key: "nsr", label: "NSR", value: String(data.nsr).padStart(9, "0") },
    { key: "employer", label: "Empregador", value: data.employerName ?? MISSING },
    {
      key: "employerDocument",
      label: documentDigits.length === 11 ? "CPF do empregador" : "CNPJ do empregador",
      value: formatDocument(data.employerDocument) ?? MISSING,
    },
  ];
  const cno = onlyDigits(data.employerCnoOrCaepf);
  if (cno) {
    rows.push({
      key: "employerCnoOrCaepf",
      label: cno.length === 12 ? "CNO" : "CAEPF",
      value: cno,
    });
  }
  rows.push(
    { key: "serviceLocation", label: "Local", value: data.serviceLocation ?? MISSING },
    { key: "employee", label: "Trabalhador", value: data.employeeName },
    { key: "employeeCpf", label: "CPF do trabalhador", value: formatDocument(data.employeeCpf) ?? MISSING },
    { key: "punchedAt", label: "Data e hora", value: punchReceiptDateTime(data.punchedAt) },
    { key: "inpiNumber", label: "Registro no INPI", value: onlyDigits(data.inpiNumber) || MISSING },
    { key: "hash", label: "Código hash (SHA-256)", value: data.hash ?? "Em cálculo" }
  );
  return rows;
}

/** O que falta para o comprovante sair completo (avisos para o RH e para a pessoa). */
export function punchReceiptMissing(data: PunchReceiptData): string[] {
  const missing: string[] = [];
  if (!data.employerName || !onlyDigits(data.employerDocument)) {
    missing.push("Identificação do empregador não configurada");
  }
  if (!data.employeeCpf) missing.push("CPF do trabalhador não cadastrado quando a marcação foi feita");
  if (!onlyDigits(data.inpiNumber)) missing.push("Programa ainda sem registro no INPI");
  if (!data.hash) missing.push("Código hash ainda em cálculo");
  return missing;
}

/** Nome do PDF do comprovante: "comprovante-ponto-2026-03-10-NSR000000123.pdf". */
export function punchReceiptFileName(data: Pick<PunchReceiptData, "nsr" | "punchedAt">): string {
  const date = repDateTime(data.punchedAt).slice(0, 10);
  return `comprovante-ponto-${date}-NSR${String(data.nsr).padStart(9, "0")}.pdf`;
}

/** Texto do comprovante (título e uma linha por campo), para compartilhar ou gerar o PDF. */
export function punchReceiptText(data: PunchReceiptData): string {
  return [PUNCH_RECEIPT_TITLE, ...punchReceiptRows(data).map((row) => `${row.label}: ${row.value}`)].join(
    "\n"
  );
}
