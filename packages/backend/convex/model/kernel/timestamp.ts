/** Limite de `Date` no ECMAScript: ±8,64e15 ms a partir de 1970. */
const MAX_DATE_MS = 8.64e15;

/**
 * Se um instante em ms serve de data num registro: positivo e dentro do que
 * `Date` representa. Fora disso o número é gravado sem erro, mas quem for
 * exibi-lo (`Intl.DateTimeFormat`, `toISOString`) lança `RangeError`.
 */
export function isValidTimestamp(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value <= MAX_DATE_MS;
}
