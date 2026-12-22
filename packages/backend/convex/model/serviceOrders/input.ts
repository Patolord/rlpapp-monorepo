import type { Infer } from "convex/values";
import { ruleViolation } from "../../lib/domainErrors";
import type { signature, visitPoint } from "../../schema/serviceOrders";
import { isValidTimestamp } from "../kernel/timestamp";

// Limpeza do que chega das telas e do aparelho do técnico.

const MAX_SIGNATURE_PATH = 40_000;
/** Só os comandos que o bloco de assinatura gera (mover e traçar). */
const SIGNATURE_PATH = /^[ML0-9., ]+$/;

export type VisitPoint = Infer<typeof visitPoint>;
export type Signature = Infer<typeof signature>;

function limit(text: string, max: number, label: string): string {
  if (text.length > max) throw ruleViolation(`${label}: use até ${max} caracteres`);
  return text;
}

/** Texto de uma linha: espaços e quebras viram um espaço só. */
export function cleanLine(value: string | undefined, max: number, label: string): string {
  return limit((value ?? "").trim().replace(/\s+/g, " "), max, label);
}

/**
 * Linha que o técnico não digitou (ex.: o endereço do cadastro do cliente, que
 * não tem limite): corta no tamanho em vez de recusar, porque ele não tem como
 * corrigir e a visita ficaria presa no aparelho.
 */
export function clipLine(value: string | undefined, max: number): string {
  // Por caractere inteiro: cortar um par substituto ao meio daria texto inválido.
  const line = Array.from((value ?? "").trim().replace(/\s+/g, " "));
  return line.slice(0, max).join("").trimEnd();
}

/** Texto longo: mantém as quebras de linha. */
export function cleanBlock(value: string | undefined, max: number, label: string): string {
  return limit((value ?? "").trim(), max, label);
}

/**
 * Hora e posição do aparelho. A hora não passa da do servidor (relógio
 * adiantado) e uma posição fora do globo é descartada, sem recusar a visita.
 */
export function cleanVisitPoint(point: VisitPoint, now: number): VisitPoint {
  const at = isValidTimestamp(point.at) ? Math.min(point.at, now) : now;
  const { lat, lng, accuracy } = point;
  if (lat === undefined || lng === undefined) return { at };
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return { at };
  return accuracy !== undefined && Number.isFinite(accuracy) && accuracy >= 0
    ? { at, lat, lng, accuracy }
    : { at, lat, lng };
}

export function cleanSignature(value: Signature | undefined): Signature | undefined {
  if (!value || value.path.trim() === "") return undefined;
  const validSize = [value.width, value.height].every((size) => size > 0 && size <= 5000);
  if (!validSize || value.path.length > MAX_SIGNATURE_PATH || !SIGNATURE_PATH.test(value.path)) {
    throw ruleViolation("Assinatura inválida: limpe e assine de novo");
  }
  const name = cleanLine(value.name, 80, "Nome de quem assinou");
  return {
    path: value.path,
    width: value.width,
    height: value.height,
    ...(name ? { name } : {}),
  };
}
