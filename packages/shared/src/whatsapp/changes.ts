/**
 * Marcas curtas do que a tela já tem, para o polling dos Atendimentos trazer
 * só o que mudou. O navegador manda as marcas das linhas que está mostrando e
 * o servidor compara com as que acabou de ler do Chatwoot: nada fica guardado
 * entre um pedido e outro, e marca que não bate só faz a linha vir de novo.
 */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/** 30 bits por linha: a chance de uma mudança passar despercebida é de 1 em 1 bilhão. */
const MARK_LENGTH = 5;
const MORE = "+";

/** JSON com as chaves em ordem: o Convex não garante a ordem dos campos. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "object" && item !== null && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item
  );
}

function hash(text: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  return h1 >>> 0;
}

export function markOf(value: unknown): string {
  let bits = hash(canonical(value));
  let mark = "";
  for (let i = 0; i < MARK_LENGTH; i += 1) {
    mark += ALPHABET[bits & 63];
    bits >>>= 6;
  }
  return mark;
}

/** As marcas das linhas, na ordem da tela, e se a lista continua. */
export function marksOf(rows: readonly unknown[], hasMore = false): string {
  return rows.map(markOf).join("") + (hasMore ? MORE : "");
}

export function parseMarks(marks: string): Set<string> {
  const known = new Set<string>();
  for (let i = 0; i + MARK_LENGTH <= marks.length; i += MARK_LENGTH) {
    known.add(marks.slice(i, i + MARK_LENGTH));
  }
  return known;
}

/** Linha que a tela já tem vai só com o id. */
export function changedRows<Row extends { id: number }>(
  rows: readonly Row[],
  marks: string
): (Row | number)[] {
  const known = parseMarks(marks);
  return rows.map((row) => (known.has(markOf(row)) ? row.id : row));
}

/** Remonta a lista a partir das linhas que a tela tinha quando pediu. */
export function applyChangedRows<Row extends { id: number }>(
  held: readonly Row[],
  changed: readonly (Row | number)[]
): Row[] {
  const byId = new Map(held.map((row) => [row.id, row]));
  return changed.flatMap((row) => {
    const full = typeof row === "number" ? byId.get(row) : row;
    return full ? [full] : [];
  });
}
