/**
 * Assinatura eletrônica das saídas do REP-P (Portaria MTP nº 671/2021, arts.
 * 86 a 88): o comprovante em PDF sai assinado em PAdES e o AFD e o AEJ com um
 * arquivo `.p7s` destacado (CAdES), com o certificado ICP-Brasil da
 * desenvolvedora (e-CNPJ). A assinatura é feita no servidor; aqui ficam os
 * estados do certificado e os textos que o painel e o app mostram.
 *
 * Sem certificado (ou com um vencido ou ilegível) o arquivo sai do mesmo jeito,
 * sem assinatura e com um aviso: nada é bloqueado.
 */

/** Dias antes do vencimento em que o painel passa a avisar. */
export const CERTIFICATE_EXPIRING_DAYS = 30;

export type SigningCertificateState =
  /** Variáveis do certificado ausentes no servidor. */
  | "missing"
  /** O arquivo ou a senha não abrem, ou falta a chave do certificado. */
  | "invalid"
  | "not_yet_valid"
  | "expired"
  /** Válido, vence em até `CERTIFICATE_EXPIRING_DAYS` dias. */
  | "expiring"
  | "valid";

/** O certificado como o servidor descreve (nunca a chave). */
export type SigningCertificateStatus = {
  state: SigningCertificateState;
  /** Titular (CN sem o CNPJ). */
  holderName: string | null;
  /** CNPJ do titular, só dígitos (e-CNPJ ICP-Brasil), quando o certificado traz. */
  holderDocument: string | null;
  /** Autoridade certificadora que emitiu. */
  issuerName: string | null;
  serialNumber: string | null;
  /** Início e fim da validade (instantes em ms). */
  notBefore: number | null;
  notAfter: number | null;
  /** Dias inteiros até o vencimento (negativo depois dele). */
  daysLeft: number | null;
  /** Emitido por uma AC da ICP-Brasil (pela cadeia que veio no arquivo). */
  icpBrasil: boolean;
  /** Autoassinado: serve só para teste. */
  selfSigned: boolean;
};

/** Um arquivo entregue com ou sem assinatura, e o aviso quando sem. */
export type SignatureOutcome = {
  signed: boolean;
  warning: string | null;
};

export const SIGNING_CERTIFICATE_STATE_LABELS: Record<SigningCertificateState, string> = {
  missing: "Não configurado",
  invalid: "Não foi possível ler",
  not_yet_valid: "Ainda não vale",
  expired: "Vencido",
  expiring: "Vence em breve",
  valid: "Válido",
};

/** O certificado assina nestes estados; nos demais o arquivo sai sem assinatura. */
export function canSignWith(state: SigningCertificateState): boolean {
  return state === "valid" || state === "expiring";
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

/** Por que o arquivo saiu sem assinatura (`null` quando o certificado assina). */
export function unsignedWarning(status: Pick<SigningCertificateStatus, "state" | "notBefore" | "notAfter">): string | null {
  switch (status.state) {
    case "valid":
    case "expiring":
      return null;
    case "missing":
      return "Arquivo sem assinatura: o certificado do desenvolvedor não está configurado";
    case "invalid":
      return "Arquivo sem assinatura: o certificado do desenvolvedor não pôde ser lido (arquivo ou senha)";
    case "expired":
      return status.notAfter === null
        ? "Arquivo sem assinatura: o certificado do desenvolvedor venceu"
        : `Arquivo sem assinatura: o certificado do desenvolvedor venceu em ${formatDate(status.notAfter)}`;
    case "not_yet_valid":
      return status.notBefore === null
        ? "Arquivo sem assinatura: o certificado do desenvolvedor ainda não vale"
        : `Arquivo sem assinatura: o certificado do desenvolvedor só vale a partir de ${formatDate(status.notBefore)}`;
  }
}

/** Avisos sobre o certificado para o RH (Configurações), além do estado. */
export function signingCertificateNotes(status: SigningCertificateStatus): string[] {
  const notes: string[] = [];
  const warning = unsignedWarning(status);
  if (warning) notes.push(warning.replace("Arquivo sem assinatura: ", "Os arquivos saem sem assinatura: "));
  if (status.state === "expiring" && status.notAfter !== null) {
    notes.push(
      `O certificado vence em ${formatDate(status.notAfter)} (${status.daysLeft ?? 0} dia(s)). Renove e troque as variáveis do servidor antes disso.`
    );
  }
  if (status.state !== "missing" && status.state !== "invalid") {
    if (status.selfSigned) {
      notes.push("Certificado autoassinado: serve só para teste, a assinatura não vale como ICP-Brasil.");
    } else if (!status.icpBrasil) {
      notes.push("O arquivo não traz a cadeia da ICP-Brasil: confira se o certificado é um e-CNPJ ICP-Brasil.");
    }
  }
  return notes;
}

/** Nome do arquivo de assinatura destacada: o do arquivo mais ".p7s". */
export function detachedSignatureFileName(fileName: string): string {
  return `${fileName}.p7s`;
}
