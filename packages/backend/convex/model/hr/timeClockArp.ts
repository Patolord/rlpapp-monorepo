/**
 * Ponto (REP-P): ARP, o Armazenamento de Registro de Ponto (Portaria MTP nº
 * 671/2021, Anexo IX, item 6).
 *
 * Uma sequência de NSR só (`timeClockCounters`, chave "nsr"), começando em 1,
 * cobre as marcações (`clockPunches`, registro "7") e as demais operações
 * (`clockRepEvents`): identificação do empregador ("2"), inclusão, alteração
 * e exclusão de empregado ("5") e eventos sensíveis ("6"). O relógio é o do
 * servidor, então não há ajuste de relógio ("4"). A RLP é um estabelecimento
 * só, então a sequência é uma só. Nada aqui muda nem apaga um registro gravado.
 *
 * - A marcação grava, no momento em que acontece, o CPF que a pessoa tinha, a
 *   hora da gravação e o hash SHA-256 do registro "7" (encadeado ao da
 *   marcação de NSR anterior). Sem CPF cadastrado ela é gravada do mesmo
 *   jeito (art. 74 da CLT: a marcação nunca é recusada), com zeros no CPF.
 * - Para não chegar a isso, só bate ponto quem tem CPF: liberar a marcação
 *   sem CPF é recusado (`assertMayClockIn`), e o CPF de quem bate ponto não é
 *   removido (só trocado).
 * - O registro "5" segue o estado da pessoa (`syncRepEmployee`): liberada com
 *   CPF é inclusão; troca de nome é alteração; troca de CPF é exclusão do
 *   CPF antigo e inclusão do novo; retirada, desativação ou exclusão do
 *   usuário é exclusão.
 */

import { afdPunchFields, afdPunchHash, type AfdSensitiveEvent } from "@rlpapp/shared/rh/afd";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { ruleViolation } from "../../lib/domainErrors";
import { hasPermission } from "../../lib/rbac";
import { nextNsr, type RepIdentity } from "./timeClockDb";

type Ctx = QueryCtx | MutationCtx;

// ---------------------------------------------------------------------------
// CPF
// ---------------------------------------------------------------------------

/** CPF atual da pessoa no ponto (só dígitos) ou `null`. */
export async function currentCpf(ctx: Ctx, userId: Id<"users">): Promise<string | null> {
  const row = await ctx.db
    .query("clockPersonCpfs")
    .withIndex("by_user_and_through", (q) => q.eq("userId", userId).eq("through", undefined))
    .unique();
  return row?.cpf ?? null;
}

/** Bate ponto agora: ativo e com a permissão. */
export function clocksIn(user: Doc<"users"> | null): boolean {
  return Boolean(user?.isActive && hasPermission(user, "ponto.registrar"));
}

/**
 * Quem bate ponto precisa de CPF: ele vai em cada marcação, no registro "5" e
 * no comprovante. Recusa liberar a marcação de quem ainda não tem.
 */
export async function assertMayClockIn(ctx: Ctx, user: Doc<"users">): Promise<void> {
  if (await currentCpf(ctx, user._id)) return;
  throw ruleViolation(
    `Informe o CPF de ${user.name} antes de liberar o ponto: o CPF vai em cada marcação e no comprovante.`
  );
}

// ---------------------------------------------------------------------------
// Marcação (registro "7")
// ---------------------------------------------------------------------------

/** Marcação de maior NSR abaixo de `beforeNsr` (ou a última de todas). */
export async function previousPunch(
  ctx: Ctx,
  beforeNsr?: number
): Promise<Doc<"clockPunches"> | null> {
  return await ctx.db
    .query("clockPunches")
    .withIndex("by_nsr", (q) => (beforeNsr === undefined ? q : q.lt("nsr", beforeNsr)))
    .order("desc")
    .first();
}

export type SealedPunch = {
  nsr: number;
  /** Hash interno da marcação anterior (cadeia de integridade). */
  prevHash: string;
  /** CPF que a pessoa tinha ao marcar. */
  cpf: string | undefined;
  /**
   * Hash do registro "7". Ausente só enquanto a marcação anterior ainda não
   * tem o dela (migração das marcações antigas em andamento): a migração
   * completa a cadeia em ordem de NSR.
   */
  afdHash: string | undefined;
};

/** NSR, CPF e hashes de uma marcação nova, gravados junto com ela. */
export async function sealPunch(
  ctx: MutationCtx,
  input: { userId: Id<"users">; punchedAt: number; recordedAt: number; offline: boolean }
): Promise<SealedPunch> {
  const previous = await previousPunch(ctx);
  const nsr = await nextNsr(ctx);
  const cpf = (await currentCpf(ctx, input.userId)) ?? undefined;
  const previousAfdHash = previous ? previous.afdHash : "";
  const afdHash =
    previousAfdHash === undefined
      ? undefined
      : afdPunchHash(
          afdPunchFields({
            nsr,
            punchedAt: input.punchedAt,
            cpf: cpf ?? null,
            recordedAt: input.recordedAt,
            offline: input.offline,
          }),
          previousAfdHash
        );
  return { nsr, prevHash: previous?.hash ?? "", cpf, afdHash };
}

/** Registro "7" como o AFD o lê: o que foi gravado na marcação. */
export function afdPunchOf(punch: Doc<"clockPunches">) {
  return {
    nsr: punch.nsr,
    punchedAt: punch.punchedAt,
    cpf: punch.cpf ?? null,
    recordedAt: punch.recordedAt ?? punch._creationTime,
    offline: punch.offline,
  };
}

// ---------------------------------------------------------------------------
// Eventos da ARP (registros "2", "5" e "6")
// ---------------------------------------------------------------------------

/** CPF de quem fez a operação, se ele tem CPF no ponto (o AFD grava zeros sem ele). */
async function responsibleCpfOf(ctx: Ctx, actor: Doc<"users"> | null): Promise<string | undefined> {
  return actor ? ((await currentCpf(ctx, actor._id)) ?? undefined) : undefined;
}

/** Último registro "2": o empregador como está na ARP. */
export async function latestEmployerEvent(
  ctx: Ctx,
  beforeNsr?: number
): Promise<Extract<Doc<"clockRepEvents">, { recordType: "2" }> | null> {
  const event = await ctx.db
    .query("clockRepEvents")
    .withIndex("by_recordType_and_nsr", (q) =>
      beforeNsr === undefined ? q.eq("recordType", "2") : q.eq("recordType", "2").lt("nsr", beforeNsr)
    )
    .order("desc")
    .first();
  return event?.recordType === "2" ? event : null;
}

/**
 * Grava o registro "2" quando a identificação do empregador muda (CNPJ, CNO,
 * razão social ou local). INPI e desenvolvedor não fazem parte dele.
 */
export async function recordEmployerIdentity(
  ctx: MutationCtx,
  actor: Doc<"users"> | null,
  identity: RepIdentity
): Promise<boolean> {
  const latest = await latestEmployerEvent(ctx);
  const next = {
    employerDocument: identity.employerDocument,
    cnoOrCaepf: identity.cnoOrCaepf,
    employerName: identity.employerName,
    serviceLocation: identity.serviceLocation,
  };
  if (
    latest &&
    latest.employerDocument === next.employerDocument &&
    latest.cnoOrCaepf === next.cnoOrCaepf &&
    latest.employerName === next.employerName &&
    latest.serviceLocation === next.serviceLocation
  ) {
    return false;
  }
  await ctx.db.insert("clockRepEvents", {
    nsr: await nextNsr(ctx),
    recordType: "2",
    recordedAt: Date.now(),
    actorUserId: actor?._id,
    responsibleCpf: await responsibleCpfOf(ctx, actor),
    ...next,
  });
  return true;
}

type EmployeeState = { cpf: string; name: string };

/** O empregado como está na ARP: o último registro "5" dele, se não for exclusão. */
async function registeredEmployee(ctx: Ctx, userId: Id<"users">): Promise<EmployeeState | null> {
  const last = await ctx.db
    .query("clockRepEvents")
    .withIndex("by_userId_and_nsr", (q) => q.eq("userId", userId))
    .order("desc")
    .first();
  if (last?.recordType !== "5" || last.operation === "E") return null;
  return { cpf: last.cpf, name: last.name };
}

/**
 * Leva a ARP ao estado atual da pessoa: grava os registros "5" que faltam
 * (nenhum, se nada mudou). Chamada depois de toda mudança que libera ou
 * retira o ponto, desativa o usuário ou troca o nome ou o CPF.
 */
export async function syncRepEmployee(
  ctx: MutationCtx,
  actor: Doc<"users"> | null,
  userId: Id<"users">
): Promise<void> {
  const user = await ctx.db.get("users", userId);
  const cpf = await currentCpf(ctx, userId);
  const desired: EmployeeState | null = user && clocksIn(user) && cpf ? { cpf, name: user.name } : null;
  const registered = await registeredEmployee(ctx, userId);
  if (desired?.cpf === registered?.cpf && desired?.name === registered?.name) return;

  const base = {
    recordType: "5" as const,
    recordedAt: Date.now(),
    actorUserId: actor?._id,
    responsibleCpf: await responsibleCpfOf(ctx, actor),
    userId,
  };
  const insert = async (operation: "I" | "A" | "E", state: EmployeeState) => {
    await ctx.db.insert("clockRepEvents", { ...base, nsr: await nextNsr(ctx), operation, ...state });
  };
  if (registered && desired && registered.cpf === desired.cpf) {
    await insert("A", desired);
    return;
  }
  if (registered) await insert("E", registered);
  if (desired) await insert("I", desired);
}

/** Registra um evento sensível do REP-P ("02", "07" ou "08"). */
export async function recordSensitiveEvent(
  ctx: MutationCtx,
  actor: Doc<"users"> | null,
  input: { eventCode: AfdSensitiveEvent; note?: string }
): Promise<Id<"clockRepEvents">> {
  const note = input.note?.trim();
  if (note && note.length > 300) throw ruleViolation("Observação com mais de 300 caracteres");
  return await ctx.db.insert("clockRepEvents", {
    nsr: await nextNsr(ctx),
    recordType: "6",
    recordedAt: Date.now(),
    actorUserId: actor?._id,
    eventCode: input.eventCode,
    note: note || undefined,
  });
}

/** Eventos da ARP com NSR na faixa `(afterNsr, toNsr]`, em ordem. */
export async function listRepEventsInRange(
  ctx: Ctx,
  input: { afterNsr: number; toNsr: number; limit: number }
): Promise<Doc<"clockRepEvents">[]> {
  return await ctx.db
    .query("clockRepEvents")
    .withIndex("by_nsr", (q) => q.gt("nsr", input.afterNsr).lte("nsr", input.toNsr))
    .take(input.limit);
}
