import { v } from "convex/values";
import { ruleViolation } from "../../lib/domainErrors";

/**
 * Referência externa (`externalSource` + `externalId`): o documento ou sistema
 * de onde um registro veio. Quem lança por automação (o agente que lê os
 * e-mails de compras, a carga de uma planilha) informa o par e o backend
 * garante um registro só por par em cada tabela, então a mesma carga pode
 * rodar de novo sem duplicar.
 *
 * - `externalSource`: tipo da origem, em maiúsculas ("CO", "NF", "PRC").
 * - `externalId`: identificador naquela origem, como está no documento
 *   ("26.37787", "15974"). Diferencia maiúsculas de minúsculas e só perde
 *   os espaços das pontas: os de dentro fazem parte do identificador.
 */

export type ExternalRef = { externalSource: string; externalId: string };

export type ExternalRefInput = {
  externalSource?: string | null;
  externalId?: string | null;
};

const MAX_SOURCE_LENGTH = 32;
const MAX_ID_LENGTH = 120;

/** Argumentos opcionais de `create`/`update`. */
export const externalRefArgs = {
  externalSource: v.optional(v.string()),
  externalId: v.optional(v.string()),
};

/** Argumentos de `upsert`, em que o par é a chave. */
export const requiredExternalRefArgs = {
  externalSource: v.string(),
  externalId: v.string(),
};

/** Campos devolvidos nas listagens (null para registros lançados à mão). */
export const externalRefReturnFields = {
  externalSource: v.union(v.string(), v.null()),
  externalId: v.union(v.string(), v.null()),
};

export function externalRefOf(doc: {
  externalSource?: string;
  externalId?: string;
}): { externalSource: string | null; externalId: string | null } {
  return {
    externalSource: doc.externalSource ?? null,
    externalId: doc.externalId ?? null,
  };
}

/** "CO:26.37787", como aparece nas mensagens e na auditoria. */
export function externalRefLabel(ref: ExternalRef): string {
  return `${ref.externalSource}:${ref.externalId}`;
}

/**
 * Normaliza o par informado. Devolve `undefined` quando nenhum dos dois veio;
 * recusa um sem o outro e formatos que não serviriam de chave.
 */
export function readExternalRef(input: ExternalRefInput): ExternalRef | undefined {
  const source = input.externalSource?.trim().toUpperCase() ?? "";
  const id = input.externalId?.trim() ?? "";
  if (!source && !id) return undefined;
  if (!source || !id) {
    throw ruleViolation(
      "Informe externalSource e externalId juntos (ex.: externalSource \"CO\", externalId \"26.37787\")"
    );
  }
  if (source.length > MAX_SOURCE_LENGTH || !/^[A-Z0-9][A-Z0-9_.-]*$/.test(source)) {
    throw ruleViolation(
      `externalSource deve ter até ${MAX_SOURCE_LENGTH} caracteres, só letras, números, ponto, hífen e sublinhado (ex.: "CO", "NF")`
    );
  }
  if (id.length > MAX_ID_LENGTH) {
    throw ruleViolation(`externalId deve ter até ${MAX_ID_LENGTH} caracteres`);
  }
  return { externalSource: source, externalId: id };
}

/** Como `readExternalRef`, para `upsert`: o par é obrigatório. */
export function requireExternalRef(input: ExternalRefInput): ExternalRef {
  const ref = readExternalRef(input);
  if (!ref) throw ruleViolation("Informe externalSource e externalId");
  return ref;
}
