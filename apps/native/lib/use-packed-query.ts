import { openPackedValue } from "@rlpapp/shared/packedValue";
import { useQuery, type OptionalRestArgsOrSkip } from "convex/react";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";

/** Só as consultas com `packedArg` (convex/lib/packedResult.ts). */
export type PackableQuery<Query extends FunctionReference<"query">> =
  "packed" extends keyof FunctionArgs<Query> ? Query : never;

/**
 * `useQuery` para listas grandes: a resposta trafega compacta e chega à tela
 * igual à de `useQuery`. Todas as telas que leem a mesma consulta devem usar
 * este hook, para dividirem uma assinatura só.
 */
export function usePackedQuery<Query extends FunctionReference<"query">>(
  query: PackableQuery<Query>,
  args: Omit<FunctionArgs<Query>, "packed"> | "skip"
): FunctionReturnType<Query> | undefined {
  const packedArgs = [args === "skip" ? args : { ...args, packed: 1 }] as unknown as OptionalRestArgsOrSkip<Query>;
  return openPackedValue(useQuery(query as Query, ...packedArgs));
}
