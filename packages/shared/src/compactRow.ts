/**
 * Linha enxuta de uma lista: campo nulo não vai na resposta (nas listas longas,
 * os nulos são boa parte dos bytes).
 */
export type CompactRow<T> = {
  [K in keyof T as null extends T[K] ? never : K]: T[K];
} & {
  [K in keyof T as null extends T[K] ? K : never]?: Exclude<T[K], null>;
};

export function omitNulls<T extends object>(row: T): CompactRow<T> {
  return Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== null && value !== undefined)
  ) as CompactRow<T>;
}
