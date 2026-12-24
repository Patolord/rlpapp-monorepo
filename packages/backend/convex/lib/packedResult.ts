import { isPackedValue, packValue } from "@rlpapp/shared/packedValue";
import { v, type Validator } from "convex/values";

/**
 * Resposta compacta (`@rlpapp/shared/packedValue`), só para quem pede com
 * `packed: 1`: os apps pedem por `usePackedQuery`, que devolve o valor já
 * aberto. Sem o argumento, a função responde como sempre (apps antigos, MCP e
 * API). O catálogo do MCP não mostra este argumento.
 */
export const packedArg = { packed: v.optional(v.literal(1)) };

const packedValueValidator = v.object({
  packed: v.literal(1),
  shapes: v.array(v.array(v.string())),
  strings: v.array(v.string()),
  value: v.any(),
});

/** `returns` que também aceita a resposta compacta, com o tipo da resposta aberta. */
export function packable<V extends Validator<unknown, "required", string>>(returns: V): V {
  return v.union(returns, packedValueValidator) as unknown as V;
}

/** Fecha a resposta quando quem chamou pediu; o tipo continua o da resposta aberta. */
export function packedOr<T>(packed: 1 | undefined, value: T): T {
  if (packed !== 1 || isPackedValue(value)) return value;
  return packValue(value) as T;
}
