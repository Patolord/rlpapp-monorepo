/**
 * Quem bate ponto: o espelho (`clockPeople`) que o app mantém com
 * `people.sync` a cada mudança no cadastro do usuário (nome, login, ativo,
 * permissão de bater ponto). O componente não lê o cadastro do app.
 */

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { MutationCtx, UserId } from "../lib/effects";

type Ctx = QueryCtx | MutationCtx;

export type Person = Doc<"clockPeople">;

/** O que o app informa de uma pessoa. */
export type PersonInput = {
  userId: UserId;
  name: string;
  login: string | null;
  active: boolean;
  /** Tem a permissão de bater ponto (mesmo inativa). */
  permitted: boolean;
};

const MAX_CLOCK_PEOPLE = 2000;

export async function getPerson(ctx: Ctx, userId: UserId): Promise<Person | null> {
  return await ctx.db
    .query("clockPeople")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

/** Bate ponto agora: ativa, não removida e com a permissão. */
export function clocksIn(person: Person | PersonInput | null): boolean {
  return Boolean(person && person.active && person.permitted && !("removed" in person && person.removed));
}

/** Pessoas que batem ponto agora, por nome. */
export async function listClockPeople(ctx: Ctx): Promise<Person[]> {
  const people = await ctx.db
    .query("clockPeople")
    .withIndex("by_active_and_permitted", (q) => q.eq("active", true).eq("permitted", true))
    .take(MAX_CLOCK_PEOPLE);
  return people
    .filter((person) => !person.removed)
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

/** Login exibido no painel. */
export function loginOf(person: Person | null | undefined): string | null {
  return person?.login ?? null;
}

/** Nome atual da pessoa, ou o gravado no registro quando ela saiu do app. */
export async function personName(ctx: Ctx, userId: UserId, fallback: string | null): Promise<string | null> {
  const person = await getPerson(ctx, userId);
  return person && !person.removed ? person.name : fallback;
}

/** Grava o estado que o app informou; devolve o anterior (`null` se não havia). */
export async function upsertPerson(
  ctx: MutationCtx,
  input: PersonInput | { userId: UserId; removed: true }
): Promise<Person | null> {
  const existing = await getPerson(ctx, input.userId);
  if ("removed" in input) {
    if (existing && !existing.removed) {
      await ctx.db.patch("clockPeople", existing._id, { removed: true, updatedAt: Date.now() });
    }
    return existing;
  }
  const fields = {
    userId: input.userId,
    name: input.name,
    login: input.login ?? undefined,
    active: input.active,
    permitted: input.permitted,
    removed: undefined,
    updatedAt: Date.now(),
  };
  if (!existing) await ctx.db.insert("clockPeople", fields);
  else if (
    existing.removed ||
    existing.name !== fields.name ||
    existing.login !== fields.login ||
    existing.active !== fields.active ||
    existing.permitted !== fields.permitted
  ) {
    await ctx.db.patch("clockPeople", existing._id, fields);
  }
  return existing;
}
