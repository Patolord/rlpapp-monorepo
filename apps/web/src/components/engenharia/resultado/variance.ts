import { formatCurrency } from "@rlpapp/shared";

/** "R$ 5.000,00 a menos que o orçado": a diferença do lucro previsto para o orçado. */
export function formatVariance(varianceCents: number): string {
  if (varianceCents === 0) return "igual ao orçado";
  const amount = formatCurrency(Math.abs(varianceCents));
  return `${amount} ${varianceCents < 0 ? "a menos" : "a mais"} que o orçado`;
}

/** "−R$ 5.000,00" / "+R$ 5.000,00", para as colunas de diferença. */
export function formatSigned(cents: number): string {
  if (cents === 0) return formatCurrency(0);
  return `${cents < 0 ? "−" : "+"}${formatCurrency(Math.abs(cents))}`;
}

export function varianceClass(cents: number): string {
  if (cents === 0) return "text-muted-foreground";
  return cents < 0 ? "font-medium text-red-600" : "font-medium text-green-700";
}
