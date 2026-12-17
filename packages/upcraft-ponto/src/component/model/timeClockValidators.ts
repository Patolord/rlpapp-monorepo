import { v } from "convex/values";
import {
  timeClockDeclarableRole,
  timeClockGeofenceStatus,
  timeClockPunchFlag,
  timeClockPunchKind,
  timeClockPunchRole,
  timeClockRequestStatus,
  timeClockRoleBasis,
  timeClockWeekSchedule,
  timeClockWorkSchedule,
  timeClockWorkScheduleKind,
} from "../validators";
import {
  timeClockOfflineClockReason,
  timeClockOfflineClockStatus,
  timeClockServerTimeSource,
  timeClockServerTimeStatus,
} from "../validators";

/** Conferência do relógio do aparelho numa marcação sem internet (`PunchClockSummary`). */
export const punchClockSummaryValidator = v.object({
  status: timeClockOfflineClockStatus,
  reason: v.union(timeClockOfflineClockReason, v.null()),
  /** Hora real estimada, "HH:MM:SS" em Brasília. */
  estimatedTimeLabel: v.union(v.string(), v.null()),
  /** Hora do aparelho menos a estimada (positivo: aparelho adiantado). */
  deviceSkewMs: v.union(v.number(), v.null()),
});

/**
 * Validadores de retorno do painel de ponto (`convex/timeClock.ts`): regras,
 * presença do dia, situação "agora" e homem-dia do mês.
 */

export const timeClockSettingsValidator = v.object({
  manDayCostCents: v.number(),
  photoRequired: v.boolean(),
  locationRequired: v.boolean(),
  duplicateWindowMinutes: v.number(),
  missedRequestMaxAgeDays: v.number(),
  entryReminderTime: v.union(v.string(), v.null()),
  exitReminderTime: v.union(v.string(), v.null()),
  reminderWeekdays: v.array(v.number()),
});

export const liveStatusValidator = v.union(
  v.literal("on_site"),
  v.literal("lunch"),
  v.literal("away"),
  v.literal("left"),
  v.literal("absent")
);

const dayPersonValidator = v.object({
  userId: v.string(),
  name: v.string(),
  login: v.union(v.string(), v.null()),
  present: v.boolean(),
  firstPunchAt: v.union(v.number(), v.null()),
  lastPunchAt: v.union(v.number(), v.null()),
  lastKind: v.union(timeClockPunchRole, v.null()),
  status: liveStatusValidator,
  /** Pendências que pedem o RH (marcação faltando, a mais, horário informado). */
  issueCount: v.number(),
  punchCount: v.number(),
  projectId: v.union(v.string(), v.null()),
  projectName: v.union(v.string(), v.null()),
  photoPunchId: v.union(v.string(), v.null()),
});

const dayPunchValidator = v.object({
  _id: v.string(),
  userId: v.string(),
  personName: v.string(),
  punchedAt: v.number(),
  timeLabel: v.string(),
  sequence: v.number(),
  /** Papel na leitura do dia. */
  kind: timeClockPunchRole,
  latitude: v.union(v.number(), v.null()),
  longitude: v.union(v.number(), v.null()),
  hasPhoto: v.boolean(),
  projectId: v.union(v.string(), v.null()),
  projectName: v.union(v.string(), v.null()),
  geofenceStatus: timeClockGeofenceStatus,
  offline: v.boolean(),
  /** Alertas da marcação (sem foto, sem localização...). */
  flags: v.array(timeClockPunchFlag),
});

const dayWorksiteValidator = v.object({
  projectId: v.string(),
  name: v.string(),
  latitude: v.number(),
  longitude: v.number(),
  radiusMeters: v.number(),
  peopleCount: v.number(),
  punchCount: v.number(),
});

export const timeClockDayValidator = v.object({
  date: v.string(),
  people: v.array(dayPersonValidator),
  punches: v.array(dayPunchValidator),
  worksites: v.array(dayWorksiteValidator),
  summary: v.object({
    total: v.number(),
    present: v.number(),
    absent: v.number(),
    punches: v.number(),
    byKind: v.object({
      entrada: v.number(),
      almoco_saida: v.number(),
      almoco_retorno: v.number(),
      saida: v.number(),
    }),
    issues: v.number(),
  }),
});

const livePersonValidator = v.object({
  userId: v.string(),
  name: v.string(),
  login: v.union(v.string(), v.null()),
  status: liveStatusValidator,
  /** Instante da última marcação (desde quando está nessa situação). */
  since: v.union(v.number(), v.null()),
  lastKind: v.union(timeClockPunchRole, v.null()),
  lastTimeLabel: v.union(v.string(), v.null()),
  projectId: v.union(v.string(), v.null()),
  projectName: v.union(v.string(), v.null()),
  locationExact: v.boolean(),
  latitude: v.union(v.number(), v.null()),
  longitude: v.union(v.number(), v.null()),
  photoPunchId: v.union(v.string(), v.null()),
  punches: v.array(
    v.object({
      timeLabel: v.string(),
      kind: timeClockPunchRole,
      projectName: v.union(v.string(), v.null()),
    })
  ),
});

const liveWorksiteValidator = v.object({
  projectId: v.string(),
  name: v.string(),
  latitude: v.number(),
  longitude: v.number(),
  radiusMeters: v.number(),
  onSite: v.number(),
  lunch: v.number(),
  away: v.number(),
  left: v.number(),
  people: v.array(
    v.object({
      userId: v.string(),
      name: v.string(),
      status: liveStatusValidator,
      since: v.union(v.number(), v.null()),
      locationExact: v.boolean(),
    })
  ),
});

export const timeClockLiveStatusValidator = v.object({
  date: v.string(),
  people: v.array(livePersonValidator),
  worksites: v.array(liveWorksiteValidator),
  summary: v.object({
    total: v.number(),
    onSite: v.number(),
    lunch: v.number(),
    away: v.number(),
    left: v.number(),
    absent: v.number(),
    outsideFence: v.number(),
  }),
});

export const timeClockMonthStatsValidator = v.object({
  from: v.string(),
  to: v.string(),
  manDayCostCents: v.number(),
  totalManDays: v.number(),
  uniquePeople: v.number(),
  uniqueWorksites: v.number(),
  byDate: v.array(v.object({ date: v.string(), presentCount: v.number() })),
  byPerson: v.array(
    v.object({
      userId: v.string(),
      personName: v.string(),
      totalDays: v.number(),
      worksites: v.array(
        v.object({
          projectId: v.union(v.string(), v.null()),
          projectName: v.union(v.string(), v.null()),
          days: v.number(),
        })
      ),
    })
  ),
  byWorksite: v.array(
    v.object({
      projectId: v.union(v.string(), v.null()),
      projectName: v.union(v.string(), v.null()),
      totalManDays: v.number(),
      uniquePeople: v.number(),
      people: v.array(
        v.object({ userId: v.string(), personName: v.string(), days: v.number() })
      ),
    })
  ),
});

// ---------------------------------------------------------------------------
// Leitura do dia (app e painel)
// ---------------------------------------------------------------------------

export const dayDetailValidator = v.object({
  date: v.string(),
  open: v.boolean(),
  /** Jornada que valia neste dia (na folga, sem almoço previsto). */
  schedule: timeClockWorkSchedule,
  /** Folga pelo horário da pessoa. */
  dayOff: v.boolean(),
  /** Nome do horário que valia (`null`: jornada antiga). */
  scheduleName: v.union(v.string(), v.null()),
  status: liveStatusValidator,
  items: v.array(
    v.object({
      id: v.string(),
      source: v.union(v.literal("punch"), v.literal("request")),
      punchId: v.union(v.string(), v.null()),
      requestId: v.union(v.string(), v.null()),
      minute: v.number(),
      timeLabel: v.string(),
      role: timeClockPunchRole,
      basis: timeClockRoleBasis,
      geofenceStatus: v.union(timeClockGeofenceStatus, v.null()),
      worksiteName: v.union(v.string(), v.null()),
      offline: v.boolean(),
      hasPhoto: v.boolean(),
      /** Alertas da marcação (vazio nos horários informados). */
      flags: v.array(timeClockPunchFlag),
      /** Sem internet: a conferência do relógio do aparelho (`null` nas demais). */
      clockCheck: v.union(punchClockSummaryValidator, v.null()),
    })
  ),
  /** Horários esquecidos deste dia que ficaram de fora ao marcar. */
  missedNotSent: v.number(),
  issues: v.array(
    v.object({
      code: v.union(
        v.literal("missing"),
        v.literal("no_lunch"),
        v.literal("extra"),
        v.literal("pending_request"),
        v.literal("short_lunch")
      ),
      severity: v.union(v.literal("action"), v.literal("info")),
      slot: v.union(timeClockPunchKind, v.null()),
      itemId: v.union(v.string(), v.null()),
      message: v.string(),
    })
  ),
});

export const requestOriginValidator = v.union(
  v.literal("app_prompt"),
  v.literal("app_manual"),
  v.literal("rh")
);

export const personDayValidator = v.object({
  personName: v.string(),
  schedule: timeClockWorkSchedule,
  day: dayDetailValidator,
  adjustments: v.array(
    v.object({
      _id: v.string(),
      punchId: v.string(),
      punchTimeLabel: v.string(),
      action: v.union(v.literal("set_role"), v.literal("set_aside"), v.literal("clear")),
      role: v.union(timeClockDeclarableRole, v.null()),
      reason: v.string(),
      byName: v.string(),
      at: v.number(),
    })
  ),
  requests: v.array(
    v.object({
      _id: v.string(),
      role: timeClockDeclarableRole,
      minute: v.number(),
      timeLabel: v.string(),
      status: timeClockRequestStatus,
      origin: requestOriginValidator,
      note: v.union(v.string(), v.null()),
      reviewNote: v.union(v.string(), v.null()),
      revision: v.number(),
      createdAt: v.number(),
    })
  ),
});

export const pendingRequestValidator = v.object({
  _id: v.string(),
  userId: v.string(),
  personName: v.string(),
  date: v.string(),
  role: timeClockDeclarableRole,
  minute: v.number(),
  timeLabel: v.string(),
  origin: requestOriginValidator,
  note: v.union(v.string(), v.null()),
  revision: v.number(),
  createdAt: v.number(),
  /** Esquecimentos da pessoa no mês do pedido (este incluído). */
  monthMissedCount: v.number(),
});

/** Esquecimentos de cada pessoa no mês (`listMonthMissedCounts`). */
export const monthMissedCountsValidator = v.object({
  from: v.string(),
  to: v.string(),
  people: v.array(
    v.object({
      userId: v.string(),
      personName: v.string(),
      /** Horários esquecidos no mês (informados pela pessoa ou incluídos pelo RH). */
      total: v.number(),
      /** Dias com pelo menos um esquecimento. */
      days: v.number(),
      informed: v.number(),
      /** Dos informados, quantos o RH recusou. */
      rejected: v.number(),
      /** Dos informados, quantos esperam o RH. */
      pending: v.number(),
      includedByRh: v.number(),
    })
  ),
});

// ---------------------------------------------------------------------------
// Integridade (cadeia de hashes e horários informados)
// ---------------------------------------------------------------------------

export const timeClockChainCheckValidator = v.object({
  /** Marcações conferidas neste lote. */
  checked: v.number(),
  /** Marcações antigas (hash sem cadeia): o hash confere, o elo não existe. */
  legacy: v.number(),
  /** Marcações ainda sem o hash do registro "7" do AFD (migração em andamento). */
  afdPending: v.number(),
  /** Eventos da ARP (registros "2", "5" e "6") no lote: ocupam os NSR entre as marcações. */
  events: v.number(),
  lastNsr: v.union(v.number(), v.null()),
  lastHash: v.union(v.string(), v.null()),
  /** Onde continuar; `null` quando a cadeia acabou. */
  nextNsr: v.union(v.number(), v.null()),
  issues: v.array(
    v.object({
      /**
       * gap: NSR faltando (marcação apagada); hash_mismatch: marcação
       * alterada; time_mismatch: data ou hora divergente do instante;
       * broken_link: não aponta para a anterior; duplicate_nsr:
       * NSR repetido; afd_hash_mismatch: o hash do registro "7" (o do
       * comprovante) não confere com os campos e o hash anterior.
       */
      kind: v.union(
        v.literal("gap"),
        v.literal("hash_mismatch"),
        v.literal("afd_hash_mismatch"),
        v.literal("time_mismatch"),
        v.literal("broken_link"),
        v.literal("duplicate_nsr")
      ),
      nsr: v.number(),
      /** Fim do intervalo faltando (só em `gap`). */
      toNsr: v.union(v.number(), v.null()),
      personName: v.union(v.string(), v.null()),
      date: v.union(v.string(), v.null()),
      timeLabel: v.union(v.string(), v.null()),
    })
  ),
});

export const timeClockMonthIntegrityValidator = v.object({
  from: v.string(),
  to: v.string(),
  /** Selo: a última marcação da cadeia agora. */
  chainHead: v.union(
    v.object({ nsr: v.number(), hash: v.string(), punchedAt: v.number() }),
    v.null()
  ),
  punchCount: v.number(),
  informedCount: v.number(),
  flaggedCount: v.number(),
  /**
   * Marcações sem internet do mês pela conferência do relógio do aparelho
   * (divergente e mexido também levam o alerta "Relógio do aparelho divergente").
   */
  offlineClock: v.object({
    total: v.number(),
    ok: v.number(),
    skewed: v.number(),
    changed: v.number(),
    unverified: v.number(),
  }),
  /** Pessoas com horário informado, marcação com alerta ou relógio não conferido no mês. */
  people: v.array(
    v.object({
      userId: v.string(),
      personName: v.string(),
      punches: v.number(),
      informed: v.number(),
      /** Horários informados sobre tudo o que conta (0 a 1). */
      informedShare: v.number(),
      flags: v.array(v.object({ flag: timeClockPunchFlag, count: v.number() })),
      /** Marcações sem internet com o relógio do aparelho não conferido. */
      clockUnverified: v.number(),
    })
  ),
  signals: v.array(
    v.object({
      kind: v.union(
        v.literal("informed_share"),
        v.literal("same_time_person"),
        v.literal("same_time_bulk")
      ),
      userIds: v.array(v.string()),
      personNames: v.array(v.string()),
      role: v.union(timeClockDeclarableRole, v.null()),
      timeLabel: v.union(v.string(), v.null()),
      dates: v.array(v.string()),
      count: v.number(),
      share: v.union(v.number(), v.null()),
    })
  ),
});

// ---------------------------------------------------------------------------
// Horários (`convex/timeClockSchedules.ts`)
// ---------------------------------------------------------------------------

export const workSchedulesViewValidator = v.object({
  schedules: v.array(
    v.object({
      _id: v.string(),
      name: v.string(),
      kind: timeClockWorkScheduleKind,
      active: v.boolean(),
      days: timeClockWeekSchedule,
      /** Horário padrão da empresa (vale para quem não tem horário próprio). */
      isDefault: v.boolean(),
      /** Quem bate ponto e segue este horário de hoje em diante. */
      peopleCount: v.number(),
      updatedAt: v.number(),
    })
  ),
  defaultScheduleId: v.union(v.string(), v.null()),
  /** Jornada antiga da empresa, enquanto nenhum horário for o padrão. */
  legacyCompanySchedule: v.union(timeClockWorkSchedule, v.null()),
});

// ---------------------------------------------------------------------------
// Comprovante (art. 79) e ARP
// ---------------------------------------------------------------------------

const nullableString = v.union(v.string(), v.null());

/** `PunchReceiptData` de `@upcraft/ponto/punchReceipt`. */
export const punchReceiptDataValidator = v.object({
  nsr: v.number(),
  employerName: nullableString,
  employerDocument: nullableString,
  employerCnoOrCaepf: nullableString,
  serviceLocation: nullableString,
  employeeName: v.string(),
  employeeCpf: nullableString,
  punchedAt: v.number(),
  inpiNumber: nullableString,
  hash: nullableString,
});

/** Um evento da ARP como o painel lista. */
export const repEventValidator = v.object({
  nsr: v.number(),
  recordType: v.union(v.literal("2"), v.literal("5"), v.literal("6")),
  recordedAt: v.number(),
  actorName: nullableString,
  /** O que aconteceu, em texto ("Inclusão de empregado", "Indisponibilidade de serviço"...). */
  label: v.string(),
  /** Pessoa ou empregador do registro. */
  subject: nullableString,
  note: nullableString,
});

/** `SigningCertificateStatus` de `@upcraft/ponto/repSignature` (nunca a chave). */
export const signingCertificateStatusValidator = v.object({
  state: v.union(
    v.literal("missing"),
    v.literal("invalid"),
    v.literal("not_yet_valid"),
    v.literal("expired"),
    v.literal("expiring"),
    v.literal("valid")
  ),
  holderName: nullableString,
  holderDocument: nullableString,
  issuerName: nullableString,
  serialNumber: nullableString,
  notBefore: v.union(v.number(), v.null()),
  notAfter: v.union(v.number(), v.null()),
  daysLeft: v.union(v.number(), v.null()),
  icpBrasil: v.boolean(),
  selfSigned: v.boolean(),
});

/** Se o arquivo entregue saiu assinado e, se não, o aviso (`SignatureOutcome`). */
export const signatureOutcomeFields = {
  signed: v.boolean(),
  warning: nullableString,
};

// ---------------------------------------------------------------------------
// Relógio do REP-P (`horaLegal.ts`)
// ---------------------------------------------------------------------------

const serverTimeCheckRowValidator = v.object({
  checkedAt: v.number(),
  status: timeClockServerTimeStatus,
  source: v.union(timeClockServerTimeSource, v.null()),
  /** Servidor menos Hora Legal (positivo: servidor adiantado). */
  serverOffsetMs: v.union(v.number(), v.null()),
  uncertaintyMs: v.union(v.number(), v.null()),
  error: v.union(v.string(), v.null()),
});

/** Situação do relógio do REP-P (`horaLegal.status`). */
export const serverTimeStatusValidator = v.object({
  /** Variação máxima admitida (30 s). */
  toleranceMs: v.number(),
  intervalMinutes: v.number(),
  /**
   * `never`: nenhuma conferência ainda; `over_tolerance`: a última leitura
   * passou da tolerância; `failing`: conferências seguidas sem leitura.
   */
  alert: v.union(v.literal("never"), v.literal("over_tolerance"), v.literal("failing"), v.null()),
  consecutiveFailures: v.number(),
  last: v.union(serverTimeCheckRowValidator, v.null()),
  lastMeasured: v.union(serverTimeCheckRowValidator, v.null()),
  /** Maior diferença das conferências lidas (até 31 dias). */
  worst: v.union(serverTimeCheckRowValidator, v.null()),
  windowCount: v.number(),
  overToleranceCount: v.number(),
  recent: v.array(serverTimeCheckRowValidator),
});
