import { ConvexError } from "convex/values";

/**
 * Recusas de regra do ponto. Saem como `ConvexError({ code, message })` com a
 * mensagem em pt-BR: o Convex troca a mensagem de um `Error` comum por
 * "Server Error" em produção, e o `ConvexError` de uma função do componente
 * chega inteiro ao app que a chamou (que o repassa ao cliente). Os códigos são
 * os mesmos que o app usa, então os clientes leem as recusas do ponto como
 * qualquer outra.
 *
 * `Error` comum fica só para defeitos internos (invariante quebrada).
 */
export type PontoErrorCode = "NOT_FOUND" | "ALREADY_EXISTS" | "RULE_VIOLATION";
export type PontoErrorData = { code: PontoErrorCode; message: string };

function pontoError(code: PontoErrorCode, message: string) {
  return new ConvexError<PontoErrorData>({ code, message });
}

/** O registro pedido não existe (ou não é visível para quem pediu). */
export function notFound(message: string) {
  return pontoError("NOT_FOUND", message);
}

/** Criar ou renomear colidiria com um registro existente. */
export function alreadyExists(message: string) {
  return pontoError("ALREADY_EXISTS", message);
}

/** Entrada ou transição de estado recusada por uma regra do ponto. */
export function ruleViolation(message: string) {
  return pontoError("RULE_VIOLATION", message);
}
