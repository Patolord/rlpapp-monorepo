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

const MAX_CPF_ROWS = 5000;

async function readCpfRows(ctx: Ctx) {
  const rows = await ctx.db.query("clockPersonCpfs").withIndex("by_user_and_through").take(MAX_CPF_ROWS + 1);
  if (rows.length > MAX_CPF_ROWS) throw ruleViolation("Histórico de CPFs grande demais para exportar");
  return rows;
}

/** A configuração mostra só o CPF atual. */
export async function listPersonCpfs(ctx: Ctx): Promise<Map<Id<"users">, string>> {
  const rows = await readCpfRows(ctx);
  return new Map(rows.filter((row) => row.through === undefined).map((row) => [row.userId, row.cpf]));
}

/** Cada CPF encerrado cobre os registros até seu limite, em ordem crescente.
 * O atual cobre o restante, inclusive pendências anteriores ao primeiro cadastro. */
async function fiscalCpfLookup(ctx: Ctx) {
  const current = new Map<Id<"users">, string>();
  const history = new Map<Id<"users">, Array<{ through: number; cpf: string }>>();
  for (const { userId, through, cpf } of await readCpfRows(ctx)) {
    if (through === undefined) current.set(userId, cpf);
    else {
      let entries = history.get(userId);
      if (!entries) history.set(userId, (entries = []));
      entries.push({ through, cpf });
    }
  }
  return (record: Doc<"clockPunches"> | Doc<"clockPunchRequests">) =>
    history.get(record.userId)?.find((entry) => record._creationTime <= entry.through)?.cpf ??
    current.get(record.userId) ?? null;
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
  if (!user) throw notFound("Usuário não encontrado");
  const existing = await ctx.db
    .query("clockPersonCpfs")
    .withIndex("by_user_and_through", (q) => q.eq("userId", input.userId).eq("through", undefined))
    .unique();
  const cpf = onlyDigits(input.cpf);

  if ((existing?.cpf ?? "") === cpf) return;
  if (input.expectedCpf !== undefined && input.expectedCpf !== (existing?.cpf ?? null)) {
    throw ruleViolation("O CPF mudou. Confira o cadastro antes de salvar de novo.");
  }
  if (cpf) {
    if (!isValidCpf(cpf)) throw ruleViolation("CPF inválido");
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
    entityLabel: user.name,
    details: cpf ? "CPF do ponto informado" : "CPF do ponto removido",
    snapshotBefore: { cpf: existing?.cpf },
    snapshotAfter: { cpf: cpf || undefined },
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

/** O NSR cresce na ordem de gravação. A última gravação de cada dia
 * basta para saber se ainda há marcações do período em lotes seguintes. */
async function hasLaterPunchInPeriod(ctx: QueryCtx, from: string, to: string, nsr: number) {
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
    if (!last) return false;
    if (last.nsr > nsr) return true;
    if (last.date === from) return false;
    before = last.date;
  }
}

/**
 * Lê as marcações depois de `afterNsr` e calcula o hash de cada registro "7"
 * (campos 1 a 7 + hash do anterior). A cadeia começa no NSR 1, então as
 * marcações antes do período também são lidas, só para o hash; saem no
 * arquivo as que têm a data no período.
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

  const cpfOf = await fiscalCpfLookup(ctx);
  const punches = await ctx.db
    .query("clockPunches")
    .withIndex("by_nsr", (q) => q.gt("nsr", input.afterNsr))
    .take(limit);

  const records: string[] = [];
  const missing = new Map<Id<"users">, string>();
  let previousHash = input.previousHash;
  let lastNsr = input.afterNsr;
  const inPeriod = (punch: Doc<"clockPunches">) => punch.date >= input.from && punch.date <= input.to;
  let lastInPage = punches.reduce((last, punch, i) => inPeriod(punch) ? i : last, -1);
  let finished = punches.length < limit;
  for (const [index, punch] of punches.entries()) {
    const cpf = cpfOf(punch);
    if (!cpf) {
      // Um CPF posterior ao último NSR do período não impede a exportação.
      // Uma marcação offline do período ainda pode chegar em um lote seguinte.
      if (index > lastInPage) {
        const endNsr = punches[punches.length - 1]!.nsr;
        if (finished || !(await hasLaterPunchInPeriod(ctx, input.from, input.to, endNsr))) {
          finished = true;
          break;
        }
        lastInPage = punches.length - 1;
      }
      missing.set(punch.userId, punch.personName);
    }
    // Sem o hash anterior não existe continuação válida. Só liste pendências.
    if (!cpf || missing.size > 0) continue;
    const fields = afdPunchFields({
      nsr: punch.nsr,
      punchedAt: punch.punchedAt,
      cpf,
      recordedAt: punch._creationTime,
      offline: punch.offline,
    });
    const hash = sha256Hex(afdPunchHashInput(fields, previousHash));
    if (inPeriod(punch)) records.push(fields + hash);
    previousHash = hash;
    lastNsr = punch.nsr;
  }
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
  const cpfOf = await fiscalCpfLookup(ctx);
  const today = toBrtDateKey(Date.now());

  // Cada CPF de uma pessoa identifica um vínculo no arquivo.
  type Day = { punches: Doc<"clockPunches">[]; requests: Doc<"clockPunchRequests">[] };
  const links = new Map<string, { userId: Id<"users">; cpf: string | null; days: Map<string, Day> }>();
  const dayOf = (record: Doc<"clockPunches"> | Doc<"clockPunchRequests">): Day => {
    const { userId, date } = record;
    const cpf = cpfOf(record);
    const key = userId + "|" + cpf;
    let link = links.get(key);
    if (!link) links.set(key, (link = { userId, cpf, days: new Map() }));
    const { days } = link;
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
  for (const { userId, cpf, days } of links.values()) {
    // Tratamento do RH no período: vale o último de cada marcação.
    const adjustments = await ctx.db
      .query("clockPunchAdjustments")
      .withIndex("by_user_and_date", (q) =>
        q.eq("userId", userId).gte("date", input.from).lte("date", input.to)
      )
      .take(MAX_AEJ_PUNCHES);
    const effective = new Map<Id<"clockPunches">, Doc<"clockPunchAdjustments">>();
    for (const adjustment of adjustments) {
      const current = effective.get(adjustment.punchId);
      if (!current || adjustment._creationTime > current._creationTime) {
        effective.set(adjustment.punchId, adjustment);
      }
    }

    const marks: AejMark[] = [];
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
      const items: AejDayItem[] = [];
      for (const item of classified.items) {
        const punch = punchById.get(item.id);
        if (punch) {
          const adjustment = effective.get(punch._id);
          items.push({
            at: punch.punchedAt,
            role: item.role,
            informed: false,
            reason: adjustment?.action === "set_aside" ? adjustment.reason : null,
          });
          continue;
        }
        const request = requestById.get(item.id);
        if (!request) continue;
        items.push({
          at: brtInstant(date, request.minute),
          role: item.role,
          informed: true,
          reason:
            request.reviewNote?.trim() ||
            request.note?.trim() ||
            (request.origin === "rh" ? INCLUDED_REASON : INFORMED_REASON),
        });
      }
      marks.push(...aejDayMarks(items, codeFor(schedule)));
    }

    const user = await ctx.db.get("users", userId);
    const name =
      user?.name ??
      [...days.values()][0]?.punches[0]?.personName ??
      [...days.values()][0]?.requests[0]?.personName ??
      "Pessoa removida";
    if (!cpf) missingCpf.push({ userId, personName: name });
    people.push({ userId, name, cpf, marks });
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
