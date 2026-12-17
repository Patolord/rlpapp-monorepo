/**
 * Ponto: horários esquecidos e tratamento do RH.
 *
 * - A pessoa informa no app o horário que esqueceu de marcar (junto com a
 *   marcação, quando o app pergunta, ou depois, em "Minhas marcações"),
 *   sempre com justificativa e só até alguns dias atrás (Configurações). O
 *   pedido fica pendente até o RH aprovar ou recusar.
 * - O RH inclui um horário, muda o papel de uma marcação ou a desconsidera,
 *   sempre com motivo. A marcação registrada nunca muda nem some (Portaria
 *   MTP 671/2021): o tratamento fica ao lado dela, com histórico e auditoria.
 */

import {
  brtMinuteOfDay,
  formatMinute,
  PUNCH_ROLE_LABEL,
  type DeclarableRole,
} from "../../logic/pontoDay";
import { canRequestMissed, MISSED_REASON_MAX_LENGTH } from "../../logic/missedRequests";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { logAudit, type Actor, type MutationCtx, type UserId } from "../lib/effects";
import { assertDateKey, monthRange, toBrtDateKey } from "./timeClock";
import { getSettings, listUserDayPunches, recomputeDaySummary } from "./timeClockDb";
import {
  isOpenDate,
  listDayRequests,
  loadUserDay,
  toDayDetail,
} from "./timeClockDay";
import { notFound, ruleViolation } from "../lib/errors";
import { findPunch, findRequest } from "./timeClockIds";
import { getPerson, personName } from "./timeClockPeople";

const MAX_TEXT = MISSED_REASON_MAX_LENGTH;

/**
 * Justificativa do horário esquecido, limpa; `null` quando falta ou passa do
 * tamanho (quem chama decide se recusa ou deixa o horário de fora).
 */
export function missedReason(value: string | undefined): string | null {
  const text = value?.trim() ?? "";
  return text && text.length <= MAX_TEXT ? text : null;
}

function requiredMissedReason(value: string): string {
  const text = missedReason(value);
  if (text) return text;
  throw ruleViolation(
    value.trim() ? "Justificativa muito longa" : "Informe a justificativa do horário esquecido"
  );
}

function cleanText(value: string | undefined, label: string, required: boolean): string | undefined {
  const text = value?.trim() ?? "";
  if (required && !text) throw ruleViolation(`Informe o ${label}`);
  if (text.length > MAX_TEXT) throw ruleViolation(`${label} muito longo`);
  return text || undefined;
}

function assertMinute(minute: number): void {
  if (!Number.isInteger(minute) || minute < 0 || minute >= 24 * 60) {
    throw ruleViolation("Horário inválido");
  }
}

// ---------------------------------------------------------------------------
// Horário esquecido (pessoa)
// ---------------------------------------------------------------------------

/**
 * Grava (ou atualiza) o horário esquecido de uma posição do dia. Um pedido
 * pendente para a mesma posição é atualizado (nova revisão); um já aprovado
 * fica como está. A resposta a uma pergunta do app que chega atrasada (fila
 * offline) nunca substitui o que a pessoa corrigiu à mão.
 */
export async function upsertMissedRequest(
  ctx: MutationCtx,
  user: { userId: UserId; name: string },
  input: {
    date: string;
    role: DeclarableRole;
    minute: number;
    origin: "app_prompt" | "app_manual";
    clientPunchId?: string;
    /** Justificativa da pessoa (obrigatória). */
    note: string;
  }
): Promise<Id<"clockPunchRequests">> {
  assertMinute(input.minute);
  const requests = await listDayRequests(ctx, user.userId, input.date);
  const approved = requests.find((r) => r.role === input.role && r.status === "approved");
  if (approved) return approved._id;
  const pending = requests.find((r) => r.role === input.role && r.status === "pending");
  if (pending) {
    if (input.origin === "app_prompt" && pending.origin === "app_manual") return pending._id;
    await ctx.db.patch("clockPunchRequests", pending._id, {
      minute: input.minute,
      note: input.note,
      origin: input.origin,
      revision: (pending.revision ?? 0) + 1,
    });
    return pending._id;
  }
  return await ctx.db.insert("clockPunchRequests", {
    userId: user.userId,
    personName: user.name,
    date: input.date,
    role: input.role,
    minute: input.minute,
    origin: input.origin,
    status: "pending",
    note: input.note,
    clientPunchId: input.clientPunchId,
    createdAt: Date.now(),
  });
}

/** A pessoa informa, pelo app, um horário que esqueceu de marcar. */
export async function requestMissedPunch(
  ctx: MutationCtx,
  user: { userId: UserId; name: string },
  input: { date: string; role: DeclarableRole; minute: number; reason: string }
): Promise<Id<"clockPunchRequests">> {
  assertDateKey(input.date);
  assertMinute(input.minute);
  const now = Date.now();
  const today = toBrtDateKey(now);
  if (input.date > today || (input.date === today && input.minute > brtMinuteOfDay(now))) {
    throw ruleViolation("O horário informado ainda não aconteceu");
  }
  const { missedRequestMaxAgeDays } = await getSettings(ctx);
  if (!canRequestMissed(input.date, today, missedRequestMaxAgeDays)) {
    throw ruleViolation(
      `Só dá para informar horário esquecido até ${missedRequestMaxAgeDays} dias atrás. Fale com o RH.`
    );
  }
  const id = await upsertMissedRequest(ctx, user, {
    date: input.date,
    role: input.role,
    minute: input.minute,
    origin: "app_manual",
    note: requiredMissedReason(input.reason),
  });
  await recomputeDaySummary(ctx, user.userId, input.date);
  return id;
}

/** A pessoa desiste de um horário informado que o RH ainda não viu. */
export async function cancelMyRequest(
  ctx: MutationCtx,
  user: { userId: UserId; name: string },
  requestId: string
): Promise<void> {
  const request = await findRequest(ctx, requestId);
  if (!request || request.userId !== user.userId) throw notFound("Pedido não encontrado");
  if (request.status !== "pending") throw ruleViolation("O RH já analisou este pedido");
  await ctx.db.patch("clockPunchRequests", request._id, { status: "canceled" });
  await recomputeDaySummary(ctx, user.userId, request.date);
}

// ---------------------------------------------------------------------------
// Tratamento (RH)
// ---------------------------------------------------------------------------

function describeRequest(request: { role: DeclarableRole; minute: number; date: string }): string {
  return `${PUNCH_ROLE_LABEL[request.role]} às ${formatMinute(request.minute)} em ${request.date}`;
}

/**
 * RH aprova ou recusa um horário informado pela pessoa. `revision` é a que o
 * RH viu: se a pessoa mudou o horário depois, a decisão não vale.
 */
export async function reviewMissedRequest(
  ctx: MutationCtx,
  actor: Actor,
  input: { requestId: string; revision: number; approve: boolean; note?: string }
): Promise<void> {
  const request = await findRequest(ctx, input.requestId);
  if (!request) throw notFound("Pedido não encontrado");
  if (request.status !== "pending") throw ruleViolation("Este pedido já foi analisado");
  if ((request.revision ?? 0) !== input.revision) {
    throw ruleViolation("A pessoa mudou este horário. Confira de novo antes de decidir.");
  }
  const reviewNote = cleanText(input.note, "motivo", !input.approve);
  const status = input.approve ? ("approved" as const) : ("rejected" as const);
  await ctx.db.patch("clockPunchRequests", request._id, {
    status,
    reviewNote,
    reviewedByUserId: actor.userId,
    reviewedAt: Date.now(),
  });
  await logAudit(ctx, actor, {
    action: "update",
    tableName: "clockPunchRequests",
    recordId: request._id,
    entityLabel: request.personName,
    details: `${input.approve ? "Horário aprovado" : "Horário recusado"}: ${describeRequest(request)}${reviewNote ? ` (${reviewNote})` : ""}`,
    snapshotBefore: { status: request.status },
    snapshotAfter: { status, reviewNote },
  });
  await recomputeDaySummary(ctx, request.userId, request.date);
}

/** RH inclui um horário que faltou (a pessoa não marcou nem informou). */
export async function includeMissedPunch(
  ctx: MutationCtx,
  actor: Actor,
  input: { userId: UserId; date: string; role: DeclarableRole; minute: number; reason: string }
): Promise<Id<"clockPunchRequests">> {
  assertDateKey(input.date);
  assertMinute(input.minute);
  const reason = cleanText(input.reason, "motivo", true)!;
  const person = await getPerson(ctx, input.userId);
  if (!person || person.removed) throw notFound("Pessoa não encontrada");
  // Entrada e saída extras podem acontecer mais de uma vez no dia: cada
  // inclusão é um intervalo próprio. As quatro posições têm um horário só.
  const isExtraRole = input.role === "entrada_extra" || input.role === "saida_extra";
  const requests = isExtraRole ? [] : await listDayRequests(ctx, person.userId, input.date);
  const same = requests.find(
    (r) => r.role === input.role && (r.status === "pending" || r.status === "approved")
  );
  const review = { status: "approved" as const, reviewedByUserId: actor.userId, reviewedAt: Date.now() };
  let id: Id<"clockPunchRequests">;
  if (same) {
    await ctx.db.patch("clockPunchRequests", same._id, {
      ...review,
      minute: input.minute,
      reviewNote: reason,
      revision: (same.revision ?? 0) + 1,
    });
    id = same._id;
  } else {
    id = await ctx.db.insert("clockPunchRequests", {
      userId: person.userId,
      personName: person.name,
      date: input.date,
      role: input.role,
      minute: input.minute,
      origin: "rh",
      note: reason,
      reviewNote: reason,
      ...review,
      createdAt: Date.now(),
    });
  }
  await logAudit(ctx, actor, {
    action: same ? "update" : "create",
    tableName: "clockPunchRequests",
    recordId: id,
    entityLabel: person.name,
    details: `Horário incluído pelo RH: ${describeRequest(input)} (${reason})`,
    snapshotBefore: same ? { status: same.status, minute: same.minute } : undefined,
    snapshotAfter: { status: "approved", minute: input.minute },
  });
  await recomputeDaySummary(ctx, person.userId, input.date);
  return id;
}

/**
 * RH trata uma marcação: muda o papel, desconsidera ou volta à leitura
 * automática. A marcação em si não muda.
 */
export async function adjustPunch(
  ctx: MutationCtx,
  actor: Actor,
  input: {
    punchId: string;
    action: "set_role" | "set_aside" | "clear";
    role?: DeclarableRole;
    reason: string;
  }
): Promise<void> {
  const punch = await findPunch(ctx, input.punchId);
  if (!punch) throw notFound("Marcação não encontrada");
  if (input.action === "set_role" && !input.role) throw ruleViolation("Escolha o tipo da marcação");
  const reason = cleanText(input.reason, "motivo", true)!;
  const adjustmentId = await ctx.db.insert("clockPunchAdjustments", {
    punchId: punch._id,
    userId: punch.userId,
    date: punch.date,
    action: input.action,
    role: input.action === "set_role" ? input.role : undefined,
    reason,
    byUserId: actor.userId,
    byName: actor.name,
    createdAt: Date.now(),
  });
  const what =
    input.action === "set_aside"
      ? "desconsiderada"
      : input.action === "clear"
        ? "voltou à leitura automática"
        : `tratada como ${PUNCH_ROLE_LABEL[input.role!].toLowerCase()}`;
  await logAudit(ctx, actor, {
    action: "create",
    tableName: "clockPunchAdjustments",
    recordId: adjustmentId,
    entityLabel: punch.personName,
    details: `Marcação de ${punch.date} às ${punch.timeLabel} (NSR ${punch.nsr}) ${what}: ${reason}`,
  });
  await recomputeDaySummary(ctx, punch.userId, punch.date);
}

// ---------------------------------------------------------------------------
// Painel do RH
// ---------------------------------------------------------------------------

/**
 * Esquecimento: horário que a pessoa não marcou e depois informou (pendente,
 * aprovado ou recusado) ou que o RH incluiu. Pedido desfeito pela pessoa não
 * conta.
 */
function countsAsMissed(request: Doc<"clockPunchRequests">): boolean {
  return request.status !== "canceled";
}

/** Limite de leitura de um mês (35 pessoas × 4 posições × 31 dias ≈ 4.300). */
const MAX_MONTH_REQUESTS = 12_000;

/** Esquecimentos de uma pessoa no mês de `date`. */
async function countPersonMonthMissed(
  ctx: QueryCtx,
  userId: UserId,
  date: string
): Promise<number> {
  const range = monthRange(Number(date.slice(0, 4)), Number(date.slice(5, 7)));
  const requests = await ctx.db
    .query("clockPunchRequests")
    .withIndex("by_user_and_date", (q) =>
      q.eq("userId", userId).gte("date", range.from).lte("date", range.to)
    )
    .take(MAX_MONTH_REQUESTS);
  return requests.filter(countsAsMissed).length;
}

/**
 * Horários informados esperando o RH, mais recentes primeiro, cada um com
 * quantos esquecimentos a pessoa já tem no mês dele (para o alerta).
 */
export async function listPendingRequests(ctx: QueryCtx) {
  const requests = await ctx.db
    .query("clockPunchRequests")
    .withIndex("by_status_and_date", (q) => q.eq("status", "pending"))
    .order("desc")
    .take(200);
  const monthCounts = new Map<string, number>();
  for (const request of requests) {
    const key = `${request.userId}|${request.date.slice(0, 7)}`;
    if (!monthCounts.has(key)) {
      monthCounts.set(key, await countPersonMonthMissed(ctx, request.userId, request.date));
    }
  }
  return requests.map((request) => ({
    _id: request._id,
    userId: request.userId,
    personName: request.personName,
    date: request.date,
    role: request.role,
    minute: request.minute,
    timeLabel: formatMinute(request.minute),
    origin: request.origin,
    note: request.note ?? null,
    revision: request.revision ?? 0,
    createdAt: request.createdAt,
    monthMissedCount: monthCounts.get(`${request.userId}|${request.date.slice(0, 7)}`) ?? 0,
  }));
}

/**
 * Esquecimentos de cada pessoa no mês, quem tem mais primeiro: os que a
 * pessoa informou (e quantos o RH recusou) e os que o RH incluiu.
 */
export async function listMonthMissedCounts(ctx: QueryCtx, input: { year: number; month: number }) {
  const range = monthRange(input.year, input.month);
  const requests: Doc<"clockPunchRequests">[] = [];
  for (const status of ["pending", "approved", "rejected"] as const) {
    requests.push(
      ...(await ctx.db
        .query("clockPunchRequests")
        .withIndex("by_status_and_date", (q) =>
          q.eq("status", status).gte("date", range.from).lte("date", range.to)
        )
        .take(MAX_MONTH_REQUESTS + 1))
    );
  }
  if (requests.length > MAX_MONTH_REQUESTS) {
    throw ruleViolation("Horários informados demais no mês para contar de uma vez.");
  }

  type Row = {
    userId: UserId;
    personName: string;
    total: number;
    informed: number;
    rejected: number;
    pending: number;
    includedByRh: number;
    dates: Set<string>;
  };
  const byUser = new Map<UserId, Row>();
  for (const request of requests.filter(countsAsMissed)) {
    const row = byUser.get(request.userId) ?? {
      userId: request.userId,
      personName: request.personName,
      total: 0,
      informed: 0,
      rejected: 0,
      pending: 0,
      includedByRh: 0,
      dates: new Set<string>(),
    };
    row.total += 1;
    row.dates.add(request.date);
    if (request.origin === "rh") row.includedByRh += 1;
    else row.informed += 1;
    if (request.status === "rejected") row.rejected += 1;
    if (request.status === "pending") row.pending += 1;
    byUser.set(request.userId, row);
  }
  const rows = [];
  for (const row of byUser.values()) {
    // Nome atual (o pedido guarda o nome do momento).
    const { dates, ...rest } = row;
    rows.push({ ...rest, personName: (await personName(ctx, row.userId, null)) ?? row.personName, days: dates.size });
  }
  return {
    from: range.from,
    to: range.to,
    people: rows.sort(
      (a, b) => b.total - a.total || a.personName.localeCompare(b.personName, "pt-BR")
    ),
  };
}

/** O dia de uma pessoa lido, com o histórico de tratamento, para o RH. */
export async function getPersonDay(
  ctx: QueryCtx,
  input: { userId: UserId; date: string; today?: string }
) {
  assertDateKey(input.date);
  const name = await personName(ctx, input.userId, null);
  const punches = await listUserDayPunches(ctx, input.userId, input.date);
  const open = isOpenDate(input.date, input.today);
  const loaded = await loadUserDay(ctx, { userId: input.userId, date: input.date, open, punches });
  const punchById = new Map(punches.map((punch) => [punch._id, punch]));
  return {
    personName: name ?? punches[0]?.personName ?? "Pessoa removida",
    schedule: loaded.schedule,
    day: toDayDetail(loaded, input.date, open),
    adjustments: loaded.adjustments
      .sort((a, b) => b._creationTime - a._creationTime)
      .map((adjustment) => ({
        _id: adjustment._id,
        punchId: adjustment.punchId,
        punchTimeLabel: punchById.get(adjustment.punchId)?.timeLabel ?? "--:--",
        action: adjustment.action,
        role: adjustment.role ?? null,
        reason: adjustment.reason,
        byName: adjustment.byName,
        at: adjustment.createdAt,
      })),
    requests: loaded.requests
      .sort((a, b) => b._creationTime - a._creationTime)
      .map((request) => ({
        _id: request._id,
        role: request.role,
        minute: request.minute,
        timeLabel: formatMinute(request.minute),
        status: request.status,
        origin: request.origin,
        note: request.note ?? null,
        reviewNote: request.reviewNote ?? null,
        revision: request.revision ?? 0,
        createdAt: request.createdAt,
      })),
  };
}
