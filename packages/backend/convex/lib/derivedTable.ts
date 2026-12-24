import type { WithoutSystemFields } from "convex/server";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/**
 * Tabela em que alguns campos repetem o que outros já dizem (`active` repete
 * `status`; `status` "paga" repete a data do pagamento). Guardar os dois é útil
 * (índices, consultas), mas quem escreve só informa o fato: o repetido é
 * calculado aqui, a cada gravação, e o tipo não deixa ninguém informá-lo.
 *
 * Toda gravação da tabela passa por `insert` e `patch`: o ESLint do backend
 * (`RECORD_WRITERS`) recusa `ctx.db.insert/patch/replace` dela em outro arquivo.
 */

type Fields<T extends TableNames> = WithoutSystemFields<Doc<T>>;

export type DerivedTable<T extends TableNames, Derived extends keyof Fields<T>> = {
  insert: (ctx: MutationCtx, facts: Omit<Fields<T>, Derived>) => Promise<Id<T>>;
  /** Grava a mudança e devolve o registro como ficou. */
  patch: (
    ctx: MutationCtx,
    stored: Doc<T>,
    change: Partial<Omit<Fields<T>, Derived>>
  ) => Promise<Doc<T>>;
  /** Campos em que o registro gravado se contradiz, com o valor certo. */
  contradictions: (stored: Doc<T>) => Partial<Fields<T>>;
};

export function derivedTable<T extends TableNames, Derived extends keyof Fields<T>>(
  table: T,
  rules: {
    /**
     * O fato por trás de um registro antigo, que pode ter sido gravado em
     * contradição (ou antes de o campo existir). Ausente: vale o gravado.
     */
    factsOf?: (stored: Doc<T>) => Partial<Fields<T>>;
    /**
     * Os campos calculados (pode completar também um fato, como a data que
     * falta). `previous` só serve para manter datas já registradas.
     */
    derive: (
      facts: Omit<Fields<T>, Derived>,
      previous: Doc<T> | null
    ) => Pick<Fields<T>, Derived> & Partial<Fields<T>>;
  }
): DerivedTable<T, Derived> {
  // `T` genérico impede o TypeScript de juntar as partes de `Doc<T>`; as
  // conversões ficam todas aqui, e quem usa a tabela tem os tipos exatos.
  const settle = (stored: Doc<T>, change: Partial<Omit<Fields<T>, Derived>>) => {
    const facts = rules.factsOf?.(stored) ?? {};
    const next = { ...stored, ...facts, ...change } as unknown as Omit<Fields<T>, Derived>;
    return { ...facts, ...change, ...rules.derive(next, stored) } as Partial<Fields<T>>;
  };

  return {
    insert: async (ctx, facts) =>
      await ctx.db.insert(table, { ...facts, ...rules.derive(facts, null) } as unknown as Fields<T>),
    patch: async (ctx, stored, change) => {
      const update = settle(stored, change);
      await ctx.db.patch(table, stored._id as Id<T>, update as Partial<Doc<T>>);
      return { ...stored, ...update } as Doc<T>;
    },
    contradictions: (stored) => {
      const settled = settle(stored, {});
      const wrong = (Object.keys(settled) as (keyof Fields<T>)[]).filter(
        (field) => settled[field] !== (stored as unknown as Fields<T>)[field]
      );
      return Object.fromEntries(wrong.map((field) => [field, settled[field]])) as Partial<Fields<T>>;
    },
  };
}
