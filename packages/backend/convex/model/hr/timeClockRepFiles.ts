/**
 * Ponto: arquivos fiscais (AFD e AEJ). Os leiautes ficam em
 * `@rlpapp/shared/rh/repFiles`; aqui, a identificação do empregador, o CPF de
 * quem bate ponto e a leitura das marcações para os arquivos.
 */

import {
  classifyDay,
  DEFAULT_WORK_SCHEDULE,
  type WorkSchedule,
} from "@rlpapp/shared/rh/pontoDay";
import {
  aejDayMarks,
  afdPunchFields,
  afdPunchHashInput,
  brtInstant,
  isValidCnpj,
  isValidCpf,
  onlyDigits,
  scheduleKey,
  type AejDayItem,
  type AejMark,
  type StoredRepIdentity,
} from "@rlpapp/shared/rh/repFiles";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { assertDateKey, toBrtDateKey } from "./timeClock";
import { getRepIdentity, saveRepIdentity, type RepIdentity } from "./timeClockDb";
import { buildDayItems } from "./timeClockDay";
import { sha256Hex } from "./timeClockPunch";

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
  actor: Doc<"users">,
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
    inpiNumber,
    developerDocument,
    developerName,
    developerEmail,
  };
  await saveRepIdentity(ctx, identity, actor._id);
  await logAudit(ctx, actor, {
    action: "update",
    tableName: "clockSettings",
    recordId: "default",
    entityLabel: "Configurar ponto",
    details: "Identificação dos arquivos fiscais (AFD/AEJ)",
    snapshotBefore: before ?? undefined,
    snapshotAfter: identity,
  });
}

// ---------------------------------------------------------------------------
// CPF de quem bate ponto
// ---------------------------------------------------------------------------

/** CPFs atuais lidos de uma vez (um por pessoa). */
const MAX_CURRENT_CPFS = 5000;
/** Trocas de CPF de uma mesma pessoa. */
const MAX_CPF_HISTORY = 200;

/** A configuração mostra só o CPF atual, sem ler o histórico. */
export async function listPersonCpfs(ctx: Ctx): Promise<Map<Id<"users">, string>> {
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
async function fiscalCpfLookup(ctx: Ctx, userIds: Iterable<Id<"users">>) {
  const histories = new Map<Id<"users">, CpfHistory>();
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
    const history = histories.get(record.userId);
    return (
      history?.retired.find((entry) => record._creationTime <= entry.through)?.cpf ??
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
  const through = Math.max(punch?._creationTime ?? 0, request?._creationTime ?? 0);
  if (through > (previous?.through ?? 0)) {
    await ctx.db.patch("clockPersonCpfs", existing._id, { through });
  } else {
    // Um CPF corrigido antes de ser usado não reserva o número.
    await ctx.db.delete("clockPersonCpfs", existing._id);
  }
}

export async function setPersonCpf(
  ctx: MutationCtx,
  actor: Doc<"users">,
  input: { userId: Id<"users">; cpf: string | null; expectedCpf?: string | null }
): Promise<void> {
  const user = await ctx.db.get("users", input.userId);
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
      const other = await ctx.db.get("users", owner.userId);
      throw ruleViolation(`Este CPF já está com ${other?.name ?? "outro usuário"}`);
    }
  }
  if (existing) await retireCpf(ctx, existing);
  if (cpf) {
    await ctx.db.insert("clockPersonCpfs", {
      userId: input.userId, cpf, updatedAt: Date.now(), updatedByUserId: actor._id,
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
}

// ---------------------------------------------------------------------------
// AFD: registros "7" em lotes, pela cadeia inteira de NSR
// ---------------------------------------------------------------------------

export const MAX_AFD_PAGE = 1000;

type MissingCpf = { userId: Id<"users">; personName: string };

export type AfdPage = {
  /** Registros "7" com data da marcação no período, prontos. */
  records: string[];
  lastNsr: number;
  /** Hash do último registro lido (entra no hash do próximo). */
  lastHash: string;
  done: boolean;
  /** CPFs que faltam para a cadeia até a última marcação do período. */
  missingCpf: MissingCpf[];
};

/** Maior NSR com data de marcação no período. O NSR cresce na ordem de
 * gravação, então a última gravação de cada data é a de maior NSR; vale
 * também para marcações offline gravadas depois do período. */
async function lastNsrInPeriod(ctx: QueryCtx, from: string, to: string): Promise<number> {
  let highest = 0;
  let before: string | undefined;
  for (;;) {
    const last = await ctx.db
      .query("clockPunches")
      .withIndex("by_date", (q) => {
        const range = q.gte("date", from);
        return before === undefined ? range.lte("date", to) : range.lt("date", before);
      })
      .order("desc")
      .first();
    if (!last) return highest;
    highest = Math.max(highest, last.nsr);
    if (last.date === from) return highest;
    before = last.date;
  }
}

/**
 * Lê as marcações depois de `afterNsr` e calcula o hash de cada registro "7"
 * (campos 1 a 7 + hash do anterior). A cadeia começa no NSR 1, então as
 * marcações antes do período também são lidas, só para o hash; saem no
 * arquivo as que têm a data no período. A leitura para no último NSR do
 * período: as marcações seguintes não entram no arquivo nem no hash dele.
 */
export async function readAfdPage(
  ctx: QueryCtx,
  input: { from: string; to: string; afterNsr: number; previousHash: string; limit?: number }
): Promise<AfdPage> {
  assertDateKey(input.from, "Data inicial");
  assertDateKey(input.to, "Data final");
  if (input.to < input.from) throw ruleViolation("Período inválido");
  if (!/^([0-9a-f]{64})?$/.test(input.previousHash)) throw ruleViolation("Hash anterior inválido");
  const limit = Math.max(1, Math.min(Math.floor(input.limit ?? MAX_AFD_PAGE), MAX_AFD_PAGE));

  const endNsr = await lastNsrInPeriod(ctx, input.from, input.to);
  const punches =
    endNsr > input.afterNsr
      ? await ctx.db
          .query("clockPunches")
          .withIndex("by_nsr", (q) => q.gt("nsr", input.afterNsr).lte("nsr", endNsr))
          .take(limit)
      : [];
  const cpfOf = await fiscalCpfLookup(ctx, punches.map((punch) => punch.userId));

  const records: string[] = [];
  const missing = new Map<Id<"users">, string>();
  let previousHash = input.previousHash;
  let lastNsr = input.afterNsr;
  for (const punch of punches) {
    const cpf = cpfOf(punch);
    // Sem o hash anterior não existe continuação válida. Só liste pendências.
    if (!cpf) missing.set(punch.userId, punch.personName);
    if (!cpf || missing.size > 0) continue;
    const fields = afdPunchFields({
      nsr: punch.nsr,
      punchedAt: punch.punchedAt,
      cpf,
      recordedAt: punch._creationTime,
      offline: punch.offline,
    });
    const hash = sha256Hex(afdPunchHashInput(fields, previousHash));
    if (punch.date >= input.from && punch.date <= input.to) records.push(fields + hash);
    previousHash = hash;
    lastNsr = punch.nsr;
  }
  const finished = punches.length < limit || punches[punches.length - 1]!.nsr >= endNsr;
  return {
    records,
    lastNsr,
    lastHash: previousHash,
    done: finished || missing.size > 0,
    missingCpf: [...missing].map(([userId, personName]) => ({ userId, personName })),
  };
}

// ---------------------------------------------------------------------------
// AEJ: as marcações lidas (entrada, saída, desconsiderada) do período
// ---------------------------------------------------------------------------

/** Período máximo de um AEJ gerado de uma vez. */
const MAX_AEJ_DAYS = 62;
const MAX_AEJ_PUNCHES = 12_000;
const MAX_AEJ_REQUESTS = 4_000;
const MAX_SCHEDULE_CHANGES = 4_000;
const MAX_AEJ_ADJUSTMENTS = 4_000;

export type AejData = {
  from: string;
  to: string;
  schedules: Array<{ code: string; schedule: WorkSchedule }>;
  people: Array<{
    userId: Id<"users">;
    name: string;
    cpf: string | null;
    marks: AejMark[];
  }>;
  missingCpf: MissingCpf[];
};

/** Jornada de cada pessoa na data, a partir de todas as mudanças (lidas uma vez). */
function scheduleLookup(rows: Doc<"clockScheduleChanges">[]) {
  const sorted = [...rows].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  const company = sorted.filter((row) => row.userId === undefined);
  return (userId: Id<"users">, date: string): WorkSchedule => {
    let own: Doc<"clockScheduleChanges"> | undefined;
    for (const row of sorted) {
      if (row.effectiveFrom > date) break;
      if (row.userId === userId) own = row;
    }
    if (own?.schedule) return own.schedule;
    let companyRow = company[0];
    for (const row of company) {
      if (row.effectiveFrom > date) break;
      companyRow = row;
    }
    return companyRow?.schedule ?? { ...DEFAULT_WORK_SCHEDULE };
  };
}

function daySpan(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

const INFORMED_REASON = "Horário esquecido informado pelo empregado e aprovado pelo RH";
const INCLUDED_REASON = "Marcação incluída pelo RH";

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

  const scheduleRows = await ctx.db.query("clockScheduleChanges").take(MAX_SCHEDULE_CHANGES + 1);
  if (scheduleRows.length > MAX_SCHEDULE_CHANGES) throw ruleViolation("Histórico de jornadas grande demais");
  const scheduleOn = scheduleLookup(scheduleRows);
  const cpfOf = await fiscalCpfLookup(ctx, [
    ...punches.map((punch) => punch.userId),
    ...requests.map((request) => request.userId),
  ]);
  const today = toBrtDateKey(Date.now());

  // O dia é lido inteiro (por pessoa); só depois cada marcação vai para o
  // vínculo do CPF que valia quando foi gravada.
  type Day = { punches: Doc<"clockPunches">[]; requests: Doc<"clockPunchRequests">[] };
  const byUser = new Map<Id<"users">, Map<string, Day>>();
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
      day.punches.sort((a, b) => a.punchedAt - b.punchedAt);
      const schedule = scheduleOn(userId, date);
      const classified = classifyDay({
        items: buildDayItems(day.punches, effective, day.requests),
        schedule,
        open: date >= today,
      });
      const punchById = new Map(day.punches.map((punch) => [punch._id as string, punch]));
      const requestById = new Map(day.requests.map((request) => [request._id as string, request]));
      const itemsByCpf = new Map<string | null, AejDayItem[]>();
      const add = (cpf: string | null, item: AejDayItem) => {
        let items = itemsByCpf.get(cpf);
        if (!items) itemsByCpf.set(cpf, (items = []));
        items.push(item);
      };
      for (const item of classified.items) {
        const punch = punchById.get(item.id);
        if (punch) {
          const adjustment = effective.get(punch._id);
          add(cpfOf(punch), {
            at: punch.punchedAt,
            role: item.role,
            informed: false,
            reason: adjustment?.action === "set_aside" ? adjustment.reason : null,
          });
          continue;
        }
        const request = requestById.get(item.id);
        if (!request) continue;
        add(cpfOf(request), {
          at: brtInstant(date, request.minute),
          role: item.role,
          informed: true,
          reason:
            request.reviewNote?.trim() ||
            request.note?.trim() ||
            (request.origin === "rh" ? INCLUDED_REASON : INFORMED_REASON),
        });
      }
      for (const [cpf, items] of itemsByCpf) {
        let marks = marksByCpf.get(cpf);
        if (!marks) marksByCpf.set(cpf, (marks = []));
        marks.push(...aejDayMarks(items, codeFor(schedule)));
      }
    }

    const user = await ctx.db.get("users", userId);
    const first = [...days.values()][0];
    const name = user?.name ?? first?.punches[0]?.personName ?? first?.requests[0]?.personName ?? "Pessoa removida";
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
