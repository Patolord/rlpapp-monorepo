/**
 * Marcação de ponto pelo app RLP (`convex/timeClockPunch.ts`): registro da
 * marcação, tela de marcação e histórico da própria pessoa.
 *
 * A marcação grava só o instante, o local e a foto. O que ela é (entrada,
 * almoço, saída...) vem da leitura do dia (`timeClockDay.ts`); quando o app
 * perguntou algo, a resposta vai junto (`declaredRole`) e os horários
 * esquecidos viram pedidos para o RH (`timeClockReview.ts`).
 */

import {
  brtMinuteOfDay,
  type ClassifiedItem,
  type DeclarableRole,
  type PunchSlot,
} from "@rlpapp/shared/rh/pontoDay";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { hasPermission } from "../../lib/rbac";
import { assertDateKey, toBrtDateKey, toBrtTimeLabel } from "./timeClock";
import {
  getPunchByClientId,
  getSettings,
  listGeofencedProjects,
  listUserDayPunches,
  MAX_PUNCHES_PER_PERSON_DAY,
  recomputeDaySummary,
} from "./timeClockDb";
import {
  isOpenDate,
  loadUserDay,
  missedNotSentOn,
  toDayDetail,
} from "./timeClockDay";
import { scheduleResolver } from "./timeClockScheduleHistory";
import { normalizePunchFlags, type PunchFlag } from "@rlpapp/shared/rh/punchFlags";
import { assessOfflineClock, type OfflineClockEvidence } from "@rlpapp/shared/rh/clockSync";
import { sanitizeClockEvidence, storedClockCheck } from "./timeClockDeviceClock";
import {
  buildChainedPunchHash,
  classifyGeofence,
  DEVICE_CLOCK_ALERT_MS,
  isDuplicatePunch,
  isPunchPhotoType,
  OFFLINE_LATE_ALERT_MS,
  PHOTO_MAX_AGE_MS,
  PUNCH_EMPLOYER_ID,
} from "./timeClockPunch";
import { sealPunch } from "./timeClockArp";
import { buildPunchReceiptData } from "./timeClockReceipt";
import { clearTimeClockReminders } from "./timeClockReminders";
import { missedReason, upsertMissedRequest } from "./timeClockReview";
import { ruleViolation } from "../../lib/domainErrors";

/** Horários esquecidos que podem ir junto com uma marcação. */
const MAX_MISSED_PER_PUNCH = 4;

async function toPunchRow(
  ctx: QueryCtx,
  punch: Doc<"clockPunches">,
  sequence: number,
  item: ClassifiedItem | undefined
) {
  const photoUrl = punch.photoStorageId ? await ctx.storage.getUrl(punch.photoStorageId) : null;
  return {
    _id: punch._id,
    date: punch.date,
    punchedAt: punch.punchedAt,
    timeLabel: punch.timeLabel,
    sequence,
    kind: item?.role ?? "entrada",
    basis: item?.basis ?? "auto",
    geofenceStatus: punch.geofenceStatus,
    worksiteName: punch.projectName ?? null,
    latitude: punch.latitude ?? null,
    longitude: punch.longitude ?? null,
    photoUrl,
    offline: punch.offline,
    nsr: punch.nsr,
    // Hash do comprovante: o do registro "7" do AFD.
    hash: punch.afdHash ?? null,
    flags: punch.flags ?? [],
    missedNotSent: missedNotSentOn([punch], punch.date),
  };
}

/** Marcações do dia com o papel de cada uma na leitura do dia. */
async function punchRowsForDay(
  ctx: QueryCtx,
  loaded: Awaited<ReturnType<typeof loadUserDay>>
) {
  const items = new Map(loaded.day.items.map((item) => [item.id, item]));
  const rows = [];
  for (const [index, punch] of loaded.punches.entries()) {
    rows.push(await toPunchRow(ctx, punch, index, items.get(punch._id)));
  }
  return rows;
}

function assertCoordinate(value: number, label: string, limit: number): void {
  if (!Number.isFinite(value) || Math.abs(value) > limit) {
    throw ruleViolation(`${label} inválida`);
  }
}

/**
 * Tudo que a tela de marcação precisa: se o usuário bate ponto, regras,
 * jornada do dia (e a semana do horário), cercas das obras, as marcações do
 * dia (com o papel de cada uma) e os horários esquecidos já informados. A data
 * é a de hoje no aparelho.
 */
export async function getPunchContext(ctx: QueryCtx, user: Doc<"users">, date: string) {
  assertDateKey(date);
  const allowed = hasPermission(user, "ponto.registrar");
  const settings = await getSettings(ctx);
  const rules = {
    photoRequired: settings.photoRequired,
    locationRequired: settings.locationRequired,
    duplicateWindowMinutes: settings.duplicateWindowMinutes,
  };
  const resolver = scheduleResolver(ctx);
  const resolved = await resolver.day(user._id, date);
  const schedule = {
    schedule: resolved.schedule,
    dayOff: resolved.dayOff,
    scheduleName: resolved.scheduleName,
    // A semana inteira: o app lê o dia certo mesmo com o cache de outro dia.
    week: (await resolver.week(user._id, date)).week,
  };
  if (!allowed) {
    return {
      date,
      allowed,
      personName: user.name,
      rules,
      ...schedule,
      worksites: [],
      punches: [],
      requests: [],
    };
  }
  const worksites = (await listGeofencedProjects(ctx)).map((project) => ({
    projectId: project._id,
    name: project.name,
    latitude: project.latitude,
    longitude: project.longitude,
    radiusMeters: project.radiusMeters,
  }));
  const loaded = await loadUserDay(ctx, {
    userId: user._id,
    date,
    open: true,
    punches: await listUserDayPunches(ctx, user._id, date),
    schedule: resolved,
  });
  const items = new Map(loaded.day.items.map((item) => [item.id, item]));
  const requests = loaded.requests
    .filter((request) => request.status === "pending" || request.status === "approved")
    .map((request) => ({
      _id: request._id,
      role: items.get(request._id)?.role ?? request.role,
      minute: request.minute,
      status: request.status,
    }));
  return {
    date,
    allowed,
    personName: user.name,
    rules,
    ...schedule,
    worksites,
    punches: await punchRowsForDay(ctx, loaded),
    requests,
  };
}

/** Limite de marcações num período do histórico (bem acima de 3 meses de uso). */
const MAX_RANGE_PUNCHES = 2000;

async function listUserRange(ctx: QueryCtx, userId: Id<"users">, from: string, to: string) {
  assertDateKey(from, "Data inicial");
  assertDateKey(to, "Data final");
  if (from > to) throw ruleViolation("Período inválido");
  const punches = await ctx.db
    .query("clockPunches")
    .withIndex("by_user_and_date", (q) => q.eq("userId", userId).gte("date", from).lte("date", to))
    .take(MAX_RANGE_PUNCHES + 1);
  // Melhor recusar do que devolver um período pela metade.
  if (punches.length > MAX_RANGE_PUNCHES) {
    throw ruleViolation("Período longo demais. Escolha um período menor.");
  }
  const byDate = new Map<string, Doc<"clockPunches">[]>();
  for (const punch of punches) byDate.set(punch.date, [...(byDate.get(punch.date) ?? []), punch]);
  // Dias só com horário informado (sem marcação) também aparecem.
  const requests = await ctx.db
    .query("clockPunchRequests")
    .withIndex("by_user_and_date", (q) => q.eq("userId", userId).gte("date", from).lte("date", to))
    .take(500);
  for (const request of requests) if (!byDate.has(request.date)) byDate.set(request.date, []);
  for (const list of byDate.values()) list.sort((a, b) => a.punchedAt - b.punchedAt);
  return byDate;
}

/** Histórico das marcações do usuário no período (mais recentes primeiro). */
export async function listMyPunches(
  ctx: QueryCtx,
  user: Doc<"users">,
  input: { from: string; to: string; today?: string }
) {
  const byDate = await listUserRange(ctx, user._id, input.from, input.to);
  const schedule = scheduleResolver(ctx).day;
  const rows = [];
  for (const [date, punches] of byDate) {
    const loaded = await loadUserDay(ctx, {
      userId: user._id,
      date,
      open: isOpenDate(date, input.today ?? input.to),
      punches,
      schedule: await schedule(user._id, date),
    });
    rows.push(...(await punchRowsForDay(ctx, loaded)));
  }
  return rows.sort((a, b) => b.punchedAt - a.punchedAt);
}

/** Dias do usuário no período, lidos (papéis e pendências), mais recentes primeiro. */
export async function listMyDays(
  ctx: QueryCtx,
  user: Doc<"users">,
  input: { from: string; to: string; today: string }
) {
  assertDateKey(input.today, "Data de hoje");
  const byDate = await listUserRange(ctx, user._id, input.from, input.to);
  // Horário esquecido que ficou de fora numa marcação de depois da meia-noite:
  // o aviso vai para o dia da captura.
  const crossDay = new Map<string, number>();
  // Inclui as marcações do dia seguinte ao período: a de 00:00 pode trazer o
  // aviso do último dia.
  const after = new Date(`${input.to}T12:00:00Z`);
  after.setUTCDate(after.getUTCDate() + 1);
  const nextDay = await listUserDayPunches(ctx, user._id, after.toISOString().slice(0, 10));
  for (const punches of [...byDate.values(), nextDay]) {
    for (const punch of punches) {
      if (!punch.missedFor || punch.missedFor === punch.date) continue;
      crossDay.set(punch.missedFor, (crossDay.get(punch.missedFor) ?? 0) + (punch.missedNotSent ?? 0));
      if (punch.missedFor < input.from || punch.missedFor > input.to) continue;
      if (!byDate.has(punch.missedFor)) byDate.set(punch.missedFor, []);
    }
  }
  const resolve = scheduleResolver(ctx).day;
  const { schedule } = await resolve(user._id, input.today);
  const days = [];
  for (const [date, punches] of byDate) {
    const open = isOpenDate(date, input.today);
    const loaded = await loadUserDay(ctx, {
      userId: user._id,
      date,
      open,
      punches,
      schedule: await resolve(user._id, date),
    });
    days.push(toDayDetail(loaded, date, open, crossDay.get(date) ?? 0));
  }
  const { missedRequestMaxAgeDays } = await getSettings(ctx);
  return {
    schedule,
    missedRequestMaxAgeDays,
    days: days.sort((a, b) => (a.date < b.date ? 1 : -1)),
  };
}

export type RegisterPunchInput = {
  clientPunchId: string;
  /** Relógio do aparelho no toque em "Registrar ponto". */
  capturedAt: number;
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  photoStorageId?: Id<"_storage">;
  /** Quando a foto foi tirada (expira em 5 min). */
  photoCapturedAt?: number;
  /** Marcação feita sem internet e enviada depois. */
  offline?: boolean;
  deviceModel?: string;
  appVersion?: string;
  /** O que a pessoa respondeu quando o app perguntou. */
  declaredRole?: DeclarableRole;
  /** Horários esquecidos informados junto (vão para o RH). */
  missed?: Array<{ role: PunchSlot; minute: number }>;
  /** Justificativa dos horários esquecidos (sem ela, eles ficam de fora). */
  missedReason?: string;
  /** Sem internet: referência de horário para conferir o relógio do aparelho. */
  clockEvidence?: OfflineClockEvidence;
};

/**
 * Registra uma marcação. Idempotente por `clientPunchId`: reenvios da fila
 * offline devolvem o comprovante já emitido. Nunca reescreve marcações
 * anteriores: o papel de cada uma é a leitura do dia.
 *
 * Só recusa o que não é uma marcação válida (identificador, coordenada ou
 * horário malformados, usuário sem permissão). O que foge da regra (sem
 * localização, sem foto, foto antiga, relógio do aparelho divergente, toque
 * repetido, envio muito atrasado) é registrado com o horário real e marcado
 * em `flags` para o RH: recusar empurraria o horário para o "horário
 * informado", que é a prova mais fraca do ponto.
 */
export async function registerPunch(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: RegisterPunchInput
) {
  const clientPunchId = input.clientPunchId.trim();
  if (!clientPunchId || clientPunchId.length > 100) {
    throw ruleViolation("Identificador da marcação inválido");
  }

  const existing = await getPunchByClientId(ctx, clientPunchId);
  if (existing) {
    if (existing.userId !== user._id) {
      throw ruleViolation("Identificador da marcação já utilizado");
    }
    return await receiptFor(ctx, existing, true);
  }

  const settings = await getSettings(ctx);
  const now = Date.now();
  const offline = input.offline ?? false;
  const flags = new Set<PunchFlag>();

  // Horário oficial: o do servidor; offline, vale o do aparelho (nunca no
  // futuro). Relógio divergente ou envio muito atrasado viram alerta.
  // Fora da faixa de `Date` (±8,64e15 ms) o horário nem vira data.
  if (!Number.isFinite(input.capturedAt) || input.capturedAt <= 0 || input.capturedAt > 8.64e15) {
    throw ruleViolation("Horário da marcação inválido");
  }
  const punchedAt = offline ? Math.min(input.capturedAt, now) : now;
  // Sem internet, o relógio do aparelho é conferido com a referência que o
  // app mandou (`@rlpapp/shared/rh/clockSync`): a hora da marcação continua a
  // declarada; a estimada e o resultado ficam ao lado, para o RH.
  const clockEvidence = offline ? sanitizeClockEvidence(input.clockEvidence) : undefined;
  const clockCheck = offline
    ? assessOfflineClock({ capturedAt: input.capturedAt, receivedAt: now, evidence: clockEvidence })
    : undefined;
  if (offline) {
    if (input.capturedAt - now > DEVICE_CLOCK_ALERT_MS) flags.add("device_clock");
    if (clockCheck?.status === "skewed" || clockCheck?.status === "changed") {
      flags.add("device_clock");
    }
    if (now - input.capturedAt > OFFLINE_LATE_ALERT_MS) flags.add("offline_late");
  } else if (Math.abs(now - input.capturedAt) > DEVICE_CLOCK_ALERT_MS) {
    flags.add("device_clock");
  }
  const date = toBrtDateKey(punchedAt);

  // Horários esquecidos: são do dia em que o aparelho os pediu (o da captura,
  // que pode ser o anterior quando a marcação chega depois da meia-noite) e
  // antes do toque, sempre com justificativa. Um horário que não confere (ou
  // sem justificativa, como os de uma versão antiga do app) não impede a
  // marcação: fica de fora e o comprovante avisa, para a pessoa informar de novo.
  const requested = input.missed ?? [];
  const reason = missedReason(input.missedReason);
  const missedDate = toBrtDateKey(input.capturedAt);
  const latestMinute =
    missedDate === date
      ? Math.min(brtMinuteOfDay(punchedAt), brtMinuteOfDay(input.capturedAt))
      : brtMinuteOfDay(input.capturedAt);
  const missed =
    reason && missedDate <= date
      ? requested
          .filter((item) => Number.isInteger(item.minute) && item.minute >= 0 && item.minute < latestMinute)
          .slice(0, MAX_MISSED_PER_PUNCH)
      : [];
  const missedNotSent = requested.length - missed.length;

  // Localização
  const hasPosition = input.latitude !== undefined && input.longitude !== undefined;
  if (hasPosition) {
    assertCoordinate(input.latitude!, "Latitude", 90);
    assertCoordinate(input.longitude!, "Longitude", 180);
  }
  if (settings.locationRequired && !hasPosition) flags.add("no_location");

  // Foto. Arquivo que não existe ou não é JPEG/PNG/WebP (ex.: SVG) fica de
  // fora, como se não tivesse vindo. Sem tipo, a rota de entrega confere o
  // arquivo e não o serve.
  let photoStorageId: Id<"_storage"> | undefined;
  if (input.photoStorageId) {
    const file = await ctx.db.system.get("_storage", input.photoStorageId);
    if (file && (!file.contentType || isPunchPhotoType(file.contentType))) {
      photoStorageId = input.photoStorageId;
      if (offline) {
        // Sem internet a foto sobe depois: a idade conta da captura da foto
        // até a da marcação, as duas pelo relógio do aparelho.
        if (
          input.photoCapturedAt !== undefined &&
          input.capturedAt - input.photoCapturedAt > PHOTO_MAX_AGE_MS
        ) {
          flags.add("photo_stale");
        }
      } else {
        // A idade da foto conta do instante mais antigo conhecido: o upload
        // (autoritativo, do servidor) ou a captura informada pelo aparelho.
        const photoTakenAt = Math.min(file._creationTime, input.photoCapturedAt ?? Infinity);
        if (now - photoTakenAt > PHOTO_MAX_AGE_MS) flags.add("photo_stale");
      }
    }
  }
  if (settings.photoRequired && !photoStorageId) flags.add("no_photo");

  const dayPunches = await listUserDayPunches(ctx, user._id, date);
  // Só um aparelho com defeito ou um abuso chega aqui (dia real tem poucas).
  if (dayPunches.length >= MAX_PUNCHES_PER_PERSON_DAY) {
    throw ruleViolation("Limite de marcações do dia atingido. Fale com o RH.");
  }

  // Toque repetido: pouco depois da marcação anterior (no tempo, não na
  // ordem de chegada: a fila offline entrega marcações antigas depois).
  const previous = dayPunches.reduce<number | null>(
    (max, punch) =>
      punch.punchedAt <= punchedAt && (max === null || punch.punchedAt > max)
        ? punch.punchedAt
        : max,
    null
  );
  if (isDuplicatePunch(previous, punchedAt, settings.duplicateWindowMinutes)) {
    flags.add("repeated");
  }

  // Cerca
  const projects = await listGeofencedProjects(ctx);
  const match = classifyGeofence(
    hasPosition ? { latitude: input.latitude!, longitude: input.longitude! } : null,
    projects
  );

  // NSR (a mesma sequência dos eventos da ARP), CPF e hash do registro "7"
  // do AFD, encadeado ao da marcação anterior, e o hash da cadeia interna.
  const sealed = await sealPunch(ctx, { userId: user._id, punchedAt, recordedAt: now, offline });
  const { nsr, prevHash } = sealed;
  const storedFlags = normalizePunchFlags(flags);
  const latitude = hasPosition ? input.latitude : undefined;
  const longitude = hasPosition ? input.longitude : undefined;
  const accuracyMeters =
    input.accuracyMeters !== undefined && Number.isFinite(input.accuracyMeters)
      ? input.accuracyMeters
      : undefined;
  const hash = buildChainedPunchHash({
    nsr,
    employerId: PUNCH_EMPLOYER_ID,
    personId: user._id,
    punchedAt,
    capturedAt: input.capturedAt,
    latitude,
    longitude,
    accuracyMeters,
    photoStorageId,
    offline,
    declaredRole: input.declaredRole,
    flags: storedFlags,
    prevHash,
  });

  const punchId = await ctx.db.insert("clockPunches", {
    userId: user._id,
    personName: user.name,
    clientPunchId,
    date,
    punchedAt,
    timeLabel: toBrtTimeLabel(punchedAt),
    declaredRole: input.declaredRole,
    missedNotSent: missedNotSent > 0 ? missedNotSent : undefined,
    missedFor: missedNotSent > 0 ? missedDate : undefined,
    latitude,
    longitude,
    accuracyMeters,
    photoStorageId,
    projectId: match.worksite?._id,
    projectName: match.worksite?.name,
    geofenceStatus: match.status,
    capturedAt: input.capturedAt,
    offline,
    deviceModel: input.deviceModel?.slice(0, 80),
    appVersion: input.appVersion?.slice(0, 40),
    flags: storedFlags.length > 0 ? storedFlags : undefined,
    nsr,
    hash,
    hashVersion: 2,
    prevHash,
    cpf: sealed.cpf,
    recordedAt: now,
    afdHash: sealed.afdHash,
    clockEvidence,
    clockCheck: clockCheck ? storedClockCheck(clockCheck) : undefined,
  });

  // `missed` só tem itens quando há justificativa.
  for (const item of missed) {
    await upsertMissedRequest(ctx, user, {
      date: missedDate,
      role: item.role,
      minute: item.minute,
      origin: "app_prompt",
      clientPunchId,
      note: reason ?? "",
    });
  }

  await recomputeDaySummary(ctx, user._id, date);
  if (missed.length > 0 && missedDate !== date) {
    await recomputeDaySummary(ctx, user._id, missedDate);
  }
  await clearTimeClockReminders(ctx, user._id);

  const inserted = await ctx.db.get("clockPunches", punchId);
  // eslint-disable-next-line no-restricted-syntax -- invariante: o registro acabou de ser gravado nesta transação
  if (!inserted) throw new Error("Falha ao gravar a marcação");
  return await receiptFor(ctx, inserted, false);
}

/**
 * Resposta da marcação: o comprovante (art. 79) e o papel da marcação na
 * leitura atual do dia.
 */
async function receiptFor(ctx: QueryCtx, punch: Doc<"clockPunches">, duplicate: boolean) {
  const punches = await listUserDayPunches(ctx, punch.userId, punch.date);
  const loaded = await loadUserDay(ctx, {
    userId: punch.userId,
    date: punch.date,
    open: isOpenDate(punch.date, toBrtDateKey(Date.now())),
    punches,
  });
  const item = loaded.day.items.find((candidate) => candidate.id === punch._id);
  return {
    punchId: punch._id,
    personName: punch.personName,
    date: punch.date,
    punchedAt: punch.punchedAt,
    timeLabel: punch.timeLabel,
    sequence: punches.findIndex((candidate) => candidate._id === punch._id),
    kind: item?.role ?? "entrada",
    geofenceStatus: punch.geofenceStatus,
    worksiteName: punch.projectName ?? null,
    nsr: punch.nsr,
    hash: punch.afdHash ?? null,
    flags: punch.flags ?? [],
    duplicate,
    missedNotSent: punch.missedNotSent ?? 0,
    comprovante: await buildPunchReceiptData(ctx, punch),
  };
}
