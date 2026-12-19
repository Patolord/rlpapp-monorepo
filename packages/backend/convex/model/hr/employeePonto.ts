/**
 * O que a ficha do funcionário leva ao ponto do usuário vinculado
 * (`employees.userId`). O CPF, a admissão e o cargo moram só na ficha (RH →
 * Funcionários). O componente REP-P guarda a cópia com histórico que os
 * arquivos fiscais precisam (o CPF da época de cada marcação, o registro "5"
 * da ARP), sempre regravada daqui: ninguém edita o CPF pelo ponto.
 */

import { toBrtDateKey } from "@upcraft/ponto/brt";
import { components } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { actorOf, ponto, pontoWritable, refreshClockPerson } from "./ponto";

/** Fichas por usuário lidas de uma vez (uma não arquivada; as arquivadas ficam no histórico). */
const MAX_EMPLOYEES_PER_USER = 20;

/** A ficha não arquivada vinculada ao usuário, ou `null`. */
export async function linkedEmployee(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">
): Promise<Doc<"employees"> | null> {
  const rows = await ctx.db
    .query("employees")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(MAX_EMPLOYEES_PER_USER);
  return rows.find((row) => !row.archivedAt) ?? null;
}

/**
 * Grava no ponto do usuário o CPF, a admissão e o cargo da ficha. Sem CPF na
 * ficha, o ponto fica sem CPF (o componente recusa tirar o CPF de quem bate
 * ponto, e a mudança inteira volta atrás). Trocar o CPF encerra o anterior,
 * que continua valendo para as marcações já feitas. Durante a manutenção da
 * virada do ponto não grava (a importação copia tudo de novo).
 */
export async function pushEmployeeToPonto(
  ctx: MutationCtx,
  actor: Doc<"users">,
  employee: Doc<"employees">
): Promise<void> {
  if (!employee.userId || employee.archivedAt) return;
  await writePersonFromEmployee(ctx, actor, employee.userId, {
    cpf: employee.cpf ?? null,
    admissionDate: employee.hiredAt !== undefined ? toBrtDateKey(employee.hiredAt) : null,
    jobTitle: employee.jobTitle?.trim() || null,
  });
}

/**
 * Tira do ponto do usuário os dados de uma ficha que deixou de ser dele
 * (desvinculada ou ligada a outro usuário).
 */
export async function clearPontoPersonData(
  ctx: MutationCtx,
  actor: Doc<"users">,
  userId: Id<"users">
): Promise<void> {
  await writePersonFromEmployee(ctx, actor, userId, { cpf: null, admissionDate: null, jobTitle: null });
}

async function writePersonFromEmployee(
  ctx: MutationCtx,
  actor: Doc<"users">,
  userId: Id<"users">,
  data: { cpf: string | null; admissionDate: string | null; jobTitle: string | null }
): Promise<void> {
  if (!(await pontoWritable(ctx))) return;
  const user = await ctx.db.get("users", userId);
  if (!user) return;
  await refreshClockPerson(ctx, actor, userId);
  const by = actorOf(actor);
  await ponto.mutate(ctx, components.ponto.files.setPersonCpf, { actor: by, userId, cpf: data.cpf });
  await ponto.mutate(ctx, components.ponto.sheet.setPersonDetails, {
    actor: by,
    userId,
    admissionDate: data.admissionDate,
    jobTitle: data.jobTitle,
  });
}
