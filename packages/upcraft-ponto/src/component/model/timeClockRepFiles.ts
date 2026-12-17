/**
 * Ponto: arquivos fiscais (AFD e AEJ). Os leiautes ficam em
 * `@upcraft/ponto/repFiles` e `@upcraft/ponto/afd`; aqui, a
 * identificação do empregador, o CPF de quem bate ponto e a leitura das
 * marcações para o AEJ. A leitura do AFD fica em `timeClockAfd.ts`.
 */

import { classifyDay, type ClassifiedDay, type WorkSchedule } from "../../logic/pontoDay";
import {
  aejDayMarks,
  brtInstant,
  isValidCnpj,
  isValidCpf,
  onlyDigits,
  scheduleKey,
  type AejDayItem,
  type AejMark,
  type StoredRepIdentity,
} from "../../logic/repFiles";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { logAudit, type Actor, type MutationCtx, type UserId } from "../lib/effects";
import { notFound, ruleViolation } from "../lib/errors";
import { assertDateKey, toBrtDateKey } from "./timeClock";
import { getRepIdentity, saveRepIdentity, type RepIdentity } from "./timeClockDb";
import { buildDayItems } from "./timeClockDay";
import { loadScheduleLookup } from "./timeClockScheduleHistory";
import { recordEmployerIdentity, syncRepEmployee } from "./timeClockArp";
import { clocksIn, getPerson, personName as currentName } from "./timeClockPeople";

type Ctx = QueryCtx | MutationCtx;

// ---------------------------------------------------------------------------
// Identificação do empregador
// ---------------------------------------------------------------------------

export async function getRepIdentityView(ctx: Ctx): Promise<StoredRepIdentity> {
  const identity = await getRepIdentity(ctx);
  return {
    employerDocument: identity?.employerDocument ?? null,
    employerName: identity?.employerName ?? null,
    cnoOrCaepf: identity?.cnoOrCaepf ?? null,
    serviceLocation: identity?.serviceLocation ?? null,
    inpiNumber: identity?.inpiNumber ?? null,
    developerDocument: identity?.developerDocument ?? null,
    developerName: identity?.developerName ?? null,
    developerEmail: identity?.developerEmail ?? null,
  };
}

function validDocument(value: string): boolean {
  return value.length === 14 ? isValidCnpj(value) : isValidCpf(value);
}

const EMAIL_PATTERN = /^[^\s@|]+@[^\s@|]+\.[^\s@|]+$/;

export async function updateRepIdentity(
  ctx: MutationCtx,
  actor: Actor,
  input: StoredRepIdentity
): Promise<void> {
  const text = (value: string | null) => value?.trim() || undefined;
  const digits = (value: string | null) => onlyDigits(value) || undefined;

  const employerDocument = digits(input.employerDocument);
  const employerName = text(input.employerName);
  if (!employerDocument || !validDocument(employerDocument)) {
    throw ruleViolation("CNPJ (ou CPF) do empregador inválido");
  }
  if (!employerName || employerName.length > 150) {
    throw ruleViolation("Informe a razão social do empregador (até 150 caracteres)");
  }
  const cnoOrCaepf = digits(input.cnoOrCaepf);
  if (cnoOrCaepf && cnoOrCaepf.length !== 12 && cnoOrCaepf.length !== 14) {
    throw ruleViolation("CNO tem 12 dígitos e CAEPF tem 14");
  }
  const serviceLocation = text(input.serviceLocation);
  if (serviceLocation && serviceLocation.length > 100) {
    throw ruleViolation("Local da prestação do serviço com mais de 100 caracteres");
  }
  const inpiNumber = digits(input.inpiNumber);
  if (inpiNumber && inpiNumber.length > 17) {
    throw ruleViolation("Número do INPI com mais de 17 dígitos");
  }
  const developerDocument = digits(input.developerDocument);
  if (developerDocument && !validDocument(developerDocument)) {
    throw ruleViolation("CNPJ (ou CPF) do desenvolvedor inválido");
  }
  const developerName = text(input.developerName);
  if (developerName && developerName.length > 150) {
    throw ruleViolation("Nome do desenvolvedor com mais de 150 caracteres");
  }
  const developerEmail = text(input.developerEmail);
  if (developerEmail && (developerEmail.length > 50 || !EMAIL_PATTERN.test(developerEmail))) {
    throw ruleViolation("E-mail do desenvolvedor inválido (até 50 caracteres)");
  }

  const before = await getRepIdentity(ctx);
  const identity: RepIdentity = {
    employerDocument,
    employerName,
    cnoOrCaepf,
    serviceLocation,
    inpiNumber,
    developerDocument,
    developerName,
    developerEmail,
  };
  await saveRepIdentity(ctx, identity, actor.userId);
  await logAudit(ctx, actor, {
    action: "update",
    tableName: "clockSettings",
    recordId: "default",
    entityLabel: "Configurar ponto",
    details: "Identificação dos arquivos fiscais (AFD/AEJ)",
    snapshotBefore: before ?? undefined,
    snapshotAfter: identity,
  });
  // Registro "2" da ARP quando a identificação do empregador mudou.
  await recordEmployerIdentity(ctx, actor, identity);
}

// ---------------------------------------------------------------------------
// CPF de quem bate ponto
// ---------------------------------------------------------------------------

/** CPFs atuais lidos de uma vez (um por pessoa). */
const MAX_CURRENT_CPFS = 5000;
/** Trocas de CPF de uma mesma pessoa. */
const MAX_CPF_HISTORY = 200;

/** A configuração mostra só o CPF atual, sem ler o histórico. */
export async function listPersonCpfs(ctx: Ctx): Promise<Map<UserId, string>> {
  const rows = await ctx.db
    .query("clockPersonCpfs")
    .withIndex("by_through", (q) => q.eq("through", undefined))
    .take(MAX_CURRENT_CPFS + 1);
  if (rows.length > MAX_CURRENT_CPFS) throw ruleViolation("CPFs demais para listar de uma vez");
  return new Map(rows.map((row) => [row.userId, row.cpf]));
}

type CpfHistory = { current: string | null; retired: Array<{ through: number; cpf: string }> };

/** Cada CPF encerrado cobre os registros até seu limite, em ordem crescente.
 * O atual cobre o restante, inclusive pendências anteriores ao primeiro cadastro.
 * Lê só o histórico das pessoas dos registros exportados. */
export async function fiscalCpfLookup(ctx: Ctx, userIds: Iterable<UserId>) {
  const histories = new Map<UserId, CpfHistory>();
  for (const userId of new Set(userIds)) {
    const rows = await ctx.db
      .query("clockPersonCpfs")
      .withIndex("by_user_and_through", (q) => q.eq("userId", userId))
      .take(MAX_CPF_HISTORY + 1);
    if (rows.length > MAX_CPF_HISTORY) throw ruleViolation("Histórico de CPFs grande demais para exportar");
    const history: CpfHistory = { current: null, retired: [] };
    for (const { through, cpf } of rows) {
      if (through === undefined) history.current = cpf;
      else history.retired.push({ through, cpf });
    }
    history.retired.sort((a, b) => a.through - b.through);
    histories.set(userId, history);
  }
  return (record: Doc<"clockPunches"> | Doc<"clockPunchRequests">) => {
    // A marcação do REP-P grava o CPF que a pessoa tinha (o mesmo do AFD).
    if ("punchedAt" in record && record.cpf) return record.cpf;
    const history = histories.get(record.userId);
    return (
      history?.retired.find((entry) => record.createdAt <= entry.through)?.cpf ??
      history?.current ??
      null
    );
  };
}

/** No histórico de auditoria (visto por quem administra) o CPF sai mascarado. */
function maskCpf(cpf: string | undefined): string | undefined {
  return cpf ? `***.***.*${cpf.slice(-4, -2)}-${cpf.slice(-2)}` : undefined;
}

/** Preserva o vínculo sem regravar as marcações. O corte é pela gravação no
 * servidor, pois a fila offline pode trazer dias antigos depois da troca. */
async function retireCpf(ctx: MutationCtx, existing: Doc<"clockPersonCpfs">) {
  const { userId } = existing;
  const [punch, request, previous] = await Promise.all([
    ctx.db.query("clockPunches").withIndex("by_user", (q) => q.eq("userId", userId)).order("desc").first(),
    ctx.db.query("clockPunchRequests").withIndex("by_user", (q) => q.eq("userId", userId)).order("desc").first(),
    ctx.db.query("clockPersonCpfs")
      .withIndex("by_user_and_through", (q) => q.eq("userId", userId).gt("through", undefined))
      .order("desc").first(),
  ]);
  const through = Math.max(punch?.createdAt ?? 0, request?.createdAt ?? 0);
  if (through > (previous?.through ?? 0)) {
    await ctx.db.patch("clockPersonCpfs", existing._id, { through });
  } else {
    // Um CPF corrigido antes de ser usado não reserva o número.
    await ctx.db.delete("clockPersonCpfs", existing._id);
  }
}

export async function setPersonCpf(
  ctx: MutationCtx,
  actor: Actor,
  input: { userId: UserId; cpf: string | null; expectedCpf?: string | null }
): Promise<void> {
  const found = await getPerson(ctx, input.userId);
  const user = found && !found.removed ? found : null;
  // Reparo: um convite cancelado antes da trava deixou horários informados sem
  // usuário. O CPF ainda pode ser informado para esses registros saírem no AEJ.
  const orphan = user
    ? null
    : await ctx.db
        .query("clockPunchRequests")
        .withIndex("by_user", (q) => q.eq("userId", input.userId))
        .first();
  if (!user && !orphan) throw notFound("Usuário não encontrado");
  const personName = user?.name ?? orphan!.personName;
  const existing = await ctx.db
    .query("clockPersonCpfs")
    .withIndex("by_user_and_through", (q) => q.eq("userId", input.userId).eq("through", undefined))
    .unique();
  // Só `null` remove; qualquer texto precisa ser um CPF válido.
  const cpf = input.cpf === null ? "" : onlyDigits(input.cpf);
  if (input.cpf !== null && !isValidCpf(cpf)) throw ruleViolation("CPF inválido");
  // Quem bate ponto precisa de CPF: troca pode, remoção não.
  if (!cpf && existing && clocksIn(user)) {
    throw ruleViolation(
      `${personName} bate ponto e precisa de CPF. Retire antes a marcação de ponto ou informe outro CPF.`
    );
  }

  if ((existing?.cpf ?? "") === cpf) return;
  if (input.expectedCpf !== undefined && input.expectedCpf !== (existing?.cpf ?? null)) {
    throw ruleViolation("O CPF mudou. Confira o cadastro antes de salvar de novo.");
  }
  if (cpf) {
    const owner = await ctx.db
      .query("clockPersonCpfs")
      .withIndex("by_cpf", (q) => q.eq("cpf", cpf))
      .first();
    if (owner && owner.userId !== input.userId) {
      const other = await currentName(ctx, owner.userId, null);
      throw ruleViolation(`Este CPF já está com ${other ?? "outro usuário"}`);
    }
  }
  if (existing) await retireCpf(ctx, existing);
  if (cpf) {
    await ctx.db.insert("clockPersonCpfs", {
      userId: input.userId, cpf, updatedAt: Date.now(), updatedByUserId: actor.userId,
    });
  }
  await logAudit(ctx, actor, {
    action: "update",
    tableName: "clockPersonCpfs",
    recordId: input.userId,
    entityLabel: personName,
    details: cpf ? "CPF do ponto informado" : "CPF do ponto removido",
    snapshotBefore: { cpf: maskCpf(existing?.cpf) },
    snapshotAfter: { cpf: maskCpf(cpf || undefined) },
  });
  // Registro "5" da ARP: inclusão (primeiro CPF) ou troca de CPF.
  if (user) await syncRepEmployee(ctx, actor, user.userId);
}

// ---------------------------------------------------------------------------
// AEJ: as marcações lidas (entrada, saída, desconsiderada) do período
// ---------------------------------------------------------------------------

export type MissingCpf = { userId: UserId; personName: string };

/** Período máximo de um AEJ gerado de uma vez. */
const MAX_AEJ_DAYS = 62;
const MAX_AEJ_PUNCHES = 12_000;
const MAX_AEJ_REQUESTS = 4_000;
const MAX_AEJ_ADJUSTMENTS = 4_000;

export type AejData = {
  from: string;
  to: string;
  schedules: Array<{ code: string; schedule: WorkSchedule }>;
  people: Array<{
    userId: UserId;
    name: string;
    cpf: string | null;
    marks: AejMark[];
  }>;
  missingCpf: MissingCpf[];
};

function daySpan(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

const INFORMED_REASON = "Horário esquecido informado pelo empregado e aprovado pelo RH";
const INCLUDED_REASON = "Marcação incluída pelo RH";

type EffectiveAdjustments = Map<Id<"clockPunches">, Doc<"clockPunchAdjustments">>;

/** Um item do dia como entra no AEJ e no espelho de ponto, com o registro de onde veio. */
export type FiscalDayItem =
  | {
      item: AejDayItem;
      source: "punch";
      record: Doc<"clockPunches">;
      /** Tratamento do RH que vale para a marcação. */
      adjustment: Doc<"clockPunchAdjustments"> | null;
    }
  | { item: AejDayItem; source: "request"; record: Doc<"clockPunchRequests">; adjustment: null };

/**
 * Um dia de uma pessoa como ele entra no AEJ e no espelho de ponto: a leitura
 * do dia com o tratamento do RH que vale para cada marcação e só os horários
 * informados aprovados (o pendente ainda não é marcação). Os dois leem por
 * aqui, então o espelho e o AEJ nunca discordam.
 */
export function fiscalDayItems(input: {
  date: string;
  punches: Doc<"clockPunches">[];
  /** Só os aprovados. */
  requests: Doc<"clockPunchRequests">[];
  effective: EffectiveAdjustments;
  schedule: WorkSchedule;
  open: boolean;
}): { day: ClassifiedDay; items: FiscalDayItem[] } {
  const punches = [...input.punches].sort((a, b) => a.punchedAt - b.punchedAt);
  const requests = input.requests.filter((request) => request.status === "approved");
  const day = classifyDay({
    items: buildDayItems(punches, input.effective, requests),
    schedule: input.schedule,
    open: input.open,
  });
  const punchById = new Map(punches.map((punch) => [punch._id as string, punch]));
  const requestById = new Map(requests.map((request) => [request._id as string, request]));
  const items: FiscalDayItem[] = [];
  for (const classified of day.items) {
    const punch = punchById.get(classified.id);
    if (punch) {
      const adjustment = input.effective.get(punch._id) ?? null;
      items.push({
        item: {
          at: punch.punchedAt,
          role: classified.role,
          informed: false,
          reason: adjustment?.action === "set_aside" ? adjustment.reason : null,
        },
        source: "punch",
        record: punch,
        adjustment,
      });
      continue;
    }
    const request = requestById.get(classified.id);
    if (!request) continue;
    items.push({
      item: {
        at: brtInstant(input.date, request.minute),
        role: classified.role,
        informed: true,
        reason:
          request.reviewNote?.trim() ||
          request.note?.trim() ||
          (request.origin === "rh" ? INCLUDED_REASON : INFORMED_REASON),
      },
      source: "request",
      record: request,
      adjustment: null,
    });
  }
  return { day, items };
}

export async function readAejData(
  ctx: QueryCtx,
  input: { from: string; to: string }
): Promise<AejData> {
  assertDateKey(input.from, "Data inicial");
  assertDateKey(input.to, "Data final");
  if (input.to < input.from) throw ruleViolation("Período inválido");
  if (daySpan(input.from, input.to) > MAX_AEJ_DAYS) {
    throw ruleViolation(`Gere o AEJ em períodos de até ${MAX_AEJ_DAYS} dias`);
  }

  const punches = await ctx.db
    .query("clockPunches")
    .withIndex("by_date", (q) => q.gte("date", input.from).lte("date", input.to))
    .take(MAX_AEJ_PUNCHES + 1);
  if (punches.length > MAX_AEJ_PUNCHES) throw ruleViolation("Marcações demais no período");
  // Só os horários informados aprovados entram (o pendente ainda não é marcação).
  const requests = await ctx.db
    .query("clockPunchRequests")
    .withIndex("by_status_and_date", (q) =>
      q.eq("status", "approved").gte("date", input.from).lte("date", input.to)
    )
    .take(MAX_AEJ_REQUESTS + 1);
  if (requests.length > MAX_AEJ_REQUESTS) throw ruleViolation("Horários informados demais no período");

  // Jornada de cada pessoa em cada dia (o horário do dia da semana).
  const scheduleOn = await loadScheduleLookup(ctx);
  if (!scheduleOn) throw ruleViolation("Histórico de horários grande demais");
  const cpfOf = await fiscalCpfLookup(ctx, [
    ...punches.map((punch) => punch.userId),
    ...requests.map((request) => request.userId),
  ]);
  const today = toBrtDateKey(Date.now());

  // O dia é lido inteiro (por pessoa); só depois cada marcação vai para o
  // vínculo do CPF que valia quando foi gravada.
  type Day = { punches: Doc<"clockPunches">[]; requests: Doc<"clockPunchRequests">[] };
  const byUser = new Map<UserId, Map<string, Day>>();
  const dayOf = ({ userId, date }: Doc<"clockPunches"> | Doc<"clockPunchRequests">): Day => {
    let days = byUser.get(userId);
    if (!days) byUser.set(userId, (days = new Map()));
    let day = days.get(date);
    if (!day) days.set(date, (day = { punches: [], requests: [] }));
    return day;
  };
  for (const punch of punches) dayOf(punch).punches.push(punch);
  for (const request of requests) dayOf(request).requests.push(request);

  const scheduleCodes = new Map<string, { code: string; schedule: WorkSchedule }>();
  const codeFor = (schedule: WorkSchedule): string => {
    const key = scheduleKey(schedule);
    let entry = scheduleCodes.get(key);
    if (!entry) {
      entry = { code: `J${scheduleCodes.size + 1}`, schedule };
      scheduleCodes.set(key, entry);
    }
    return entry.code;
  };

  const people: AejData["people"] = [];
  const missingCpf: MissingCpf[] = [];
  for (const [userId, days] of byUser) {
    // Tratamento do RH no período: vale o último de cada marcação. Sem a
    // leitura completa, o arquivo poderia trazer uma decisão já trocada.
    const adjustments = await ctx.db
      .query("clockPunchAdjustments")
      .withIndex("by_user_and_date", (q) =>
        q.eq("userId", userId).gte("date", input.from).lte("date", input.to)
      )
      .take(MAX_AEJ_ADJUSTMENTS + 1);
    if (adjustments.length > MAX_AEJ_ADJUSTMENTS) {
      throw ruleViolation("Tratamentos do RH demais no período. Gere o AEJ em um período menor.");
    }
    const effective = new Map<Id<"clockPunches">, Doc<"clockPunchAdjustments">>();
    for (const adjustment of adjustments) {
      const current = effective.get(adjustment.punchId);
      if (!current || adjustment._creationTime > current._creationTime) {
        effective.set(adjustment.punchId, adjustment);
      }
    }

    // Marcações por CPF (normalmente um só no período).
    const marksByCpf = new Map<string | null, AejMark[]>();
    for (const date of [...days.keys()].sort()) {
      const day = days.get(date)!;
      // Na folga trabalhada, o horário contratual é a entrada e a saída do
      // primeiro dia de trabalho da semana, sem intervalo.
      const { schedule } = scheduleOn(userId, date);
      const fiscal = fiscalDayItems({
        date,
        punches: day.punches,
        requests: day.requests,
        effective,
        schedule,
        open: date >= today,
      });
      const itemsByCpf = new Map<string | null, AejDayItem[]>();
      for (const { item, record } of fiscal.items) {
        const cpf = cpfOf(record);
        let items = itemsByCpf.get(cpf);
        if (!items) itemsByCpf.set(cpf, (items = []));
        items.push(item);
      }
      for (const [cpf, items] of itemsByCpf) {
        let marks = marksByCpf.get(cpf);
        if (!marks) marksByCpf.set(cpf, (marks = []));
        marks.push(...aejDayMarks(items, codeFor(schedule)));
      }
    }

    const first = [...days.values()][0];
    const name = (await currentName(ctx, userId, null)) ?? first?.punches[0]?.personName ?? first?.requests[0]?.personName ?? "Pessoa removida";
    for (const [cpf, marks] of marksByCpf) {
      if (!cpf) missingCpf.push({ userId, personName: name });
      people.push({ userId, name, cpf, marks });
    }
  }

  people.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return {
    from: input.from,
    to: input.to,
    schedules: [...scheduleCodes.values()],
    people,
    missingCpf: missingCpf.sort((a, b) => a.personName.localeCompare(b.personName, "pt-BR")),
  };
}
