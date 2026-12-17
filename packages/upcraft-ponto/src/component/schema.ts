import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  timeClockDeclarableRole,
  timeClockGeofenceStatus,
  timeClockOfflineClockCheck,
  timeClockOfflineClockEvidence,
  timeClockPunchFlag,
  timeClockPunchKind,
  timeClockPunchRole,
  timeClockRequestStatus,
  timeClockServerTimeSource,
  timeClockServerTimeStatus,
  timeClockWeekSchedule,
  timeClockWorkSchedule,
  timeClockWorkScheduleKind,
} from "./validators";

/**
 * Tabelas do REP-P (Portaria MTP nº 671/2021). Quem bate ponto é um id
 * externo (`userId`, o usuário do app que instala o componente); obras e
 * fotos também são ids do app, guardados como texto.
 *
 * `createdAt` faz o papel do `_creationTime` dos registros (o AFD, o
 * histórico do CPF e a ordem dos tratamentos dependem dele): é a hora da
 * gravação ou, nos registros importados do app, o `_creationTime` original.
 * `legacyId` é o id do registro no app antes da migração para o componente
 * (aparelhos e telas abertas ainda podem mandar esses ids).
 */
export default defineSchema({
  // Singleton (key = "default"): preferências do módulo de ponto.
  clockSettings: defineTable({
    key: v.literal("default"),
    // Custo estimado de um homem-dia (para o relatório mensal).
    manDayCostCents: v.number(),
    photoRequired: v.boolean(),
    locationRequired: v.boolean(),
    // Janela (min) dos toques repetidos.
    duplicateWindowMinutes: v.number(),
    // Até quantos dias atrás a pessoa informa um horário esquecido (3 a 7);
    // ausente = padrão (`MISSED_REQUEST_MAX_AGE_DAYS_DEFAULT`).
    missedRequestMaxAgeDays: v.optional(v.number()),
    // Lembretes ("HH:MM" em Brasília; ausente = desligado).
    entryReminderTime: v.optional(v.string()),
    exitReminderTime: v.optional(v.string()),
    // Dias da semana dos lembretes (0 = domingo); ausente = segunda a sexta.
    reminderWeekdays: v.optional(v.array(v.number())),
    // Último dia ("YYYY-MM-DD") em que cada lembrete saiu, para não repetir.
    entryReminderSentOn: v.optional(v.string()),
    exitReminderSentOn: v.optional(v.string()),
    // Identificação nos arquivos fiscais (AFD e AEJ). CNPJ/CPF só com dígitos.
    repIdentity: v.optional(
      v.object({
        employerDocument: v.string(),
        employerName: v.string(),
        // CNO (12 dígitos) ou CAEPF (14 dígitos), quando existir.
        cnoOrCaepf: v.optional(v.string()),
        // Local da prestação do serviço ou endereço do estabelecimento.
        serviceLocation: v.optional(v.string()),
        // Registro do programa no INPI (REP-P).
        inpiNumber: v.optional(v.string()),
        // Desenvolvedor do programa; ausente = o próprio empregador.
        developerDocument: v.optional(v.string()),
        developerName: v.optional(v.string()),
        developerEmail: v.optional(v.string()),
      })
    ),
    // Empregador no hash da cadeia interna das marcações (`chainedPunchHash`).
    // Fixado na primeira marcação (ou na importação) e nunca mais trocado:
    // mudar quebraria a conferência das marcações já gravadas.
    chainEmployerId: v.optional(v.string()),
    updatedAt: v.number(),
    updatedByUserId: v.optional(v.string()),
    legacyId: v.optional(v.string()),
  }).index("by_key", ["key"]),

  // Espelho de quem pode bater ponto, mantido pelo app (`people.sync`): o
  // nome e o login vão nas telas e no registro "5"; `active` e `permitted`
  // dizem se a pessoa bate ponto agora.
  clockPeople: defineTable({
    userId: v.string(),
    name: v.string(),
    login: v.optional(v.string()),
    active: v.boolean(),
    // Tem a permissão de bater ponto (mesmo inativa).
    permitted: v.boolean(),
    // Removida do app (o histórico do ponto fica).
    removed: v.optional(v.boolean()),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_active_and_permitted", ["active", "permitted"]),

  // CPF de quem bate ponto (vai no AFD e no AEJ).
  clockPersonCpfs: defineTable({
    userId: v.string(),
    // Só dígitos (11).
    cpf: v.string(),
    // Até qual `createdAt` de marcação ou pedido este CPF vale (ausente = atual).
    through: v.optional(v.number()),
    updatedAt: v.number(),
    updatedByUserId: v.string(),
    legacyId: v.optional(v.string()),
  })
    .index("by_user_and_through", ["userId", "through"])
    .index("by_through", ["through"])
    .index("by_cpf", ["cpf"]),

  // Admissão e cargo de quem bate ponto (vão no espelho de ponto).
  clockPersonDetails: defineTable({
    userId: v.string(),
    // "YYYY-MM-DD".
    admissionDate: v.optional(v.string()),
    jobTitle: v.optional(v.string()),
    updatedAt: v.number(),
    updatedByUserId: v.string(),
    legacyId: v.optional(v.string()),
  }).index("by_user", ["userId"]),

  // Contadores monotônicos. "nsr": o NSR do REP-P, uma sequência só para as
  // marcações (`clockPunches`) e os eventos da ARP (`clockRepEvents`).
  timeClockCounters: defineTable({
    key: v.string(),
    value: v.number(),
    legacyId: v.optional(v.string()),
  }).index("by_key", ["key"]),

  // Uma linha por marcação. Nunca muda nem é apagada.
  clockPunches: defineTable({
    userId: v.string(),
    // Nome da pessoa no momento da marcação (vai no comprovante).
    personName: v.string(),
    // Chave de idempotência gerada no aparelho (reenvio da fila offline).
    clientPunchId: v.string(),
    // Dia civil em Brasília ("YYYY-MM-DD").
    date: v.string(),
    // Horário oficial, atribuído pelo servidor (offline: o do aparelho).
    punchedAt: v.number(),
    // "HH:MM" em Brasília.
    timeLabel: v.string(),
    // Legado: posição e tipo pela ordem no dia (não são mais gravados).
    sequence: v.optional(v.number()),
    kind: v.optional(timeClockPunchKind),
    // O que a pessoa respondeu no app na hora (ex.: "saio e volto").
    declaredRole: v.optional(timeClockDeclarableRole),
    // Horários esquecidos enviados junto que não conferiam e ficaram de fora.
    missedNotSent: v.optional(v.number()),
    // Dia ("YYYY-MM-DD") desses horários.
    missedFor: v.optional(v.string()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    accuracyMeters: v.optional(v.number()),
    // Foto no armazenamento do app (id de `_storage` do app, como texto).
    photoStorageId: v.optional(v.string()),
    // Obra (id do app) da cerca que contém a posição ou, fora de todas, a
    // mais próxima (`geofenceStatus` diz qual dos dois).
    projectId: v.optional(v.string()),
    projectName: v.optional(v.string()),
    geofenceStatus: timeClockGeofenceStatus,
    // Relógio do aparelho no toque em "Registrar ponto".
    capturedAt: v.number(),
    offline: v.boolean(),
    deviceModel: v.optional(v.string()),
    appVersion: v.optional(v.string()),
    flags: v.optional(v.array(timeClockPunchFlag)),
    // NSR (sequência única com `clockRepEvents`) e hash da cadeia interna.
    nsr: v.number(),
    hash: v.string(),
    // Registro "7" do AFD gravado na marcação: CPF, hora da gravação e hash
    // SHA-256 encadeado ao `afdHash` da marcação de NSR anterior.
    cpf: v.optional(v.string()),
    recordedAt: v.optional(v.number()),
    afdHash: v.optional(v.string()),
    hashVersion: v.optional(v.literal(2)),
    prevHash: v.optional(v.string()),
    clockEvidence: v.optional(timeClockOfflineClockEvidence),
    clockCheck: v.optional(timeClockOfflineClockCheck),
    createdAt: v.number(),
    legacyId: v.optional(v.string()),
  })
    .index("by_nsr", ["nsr"])
    .index("by_user", ["userId"])
    .index("by_date", ["date"])
    .index("by_user_and_date", ["userId", "date"])
    .index("by_client_punch_id", ["clientPunchId"])
    .index("by_created_at", ["createdAt"])
    .index("by_legacy_id", ["legacyId"]),

  // ARP: as operações do REP-P que não são marcação ("2", "5" e "6" do AFD).
  clockRepEvents: defineTable(
    v.union(
      v.object({
        nsr: v.number(),
        recordType: v.literal("2"),
        recordedAt: v.number(),
        // Quem fez a operação; ausente = o sistema.
        actorUserId: v.optional(v.string()),
        responsibleCpf: v.optional(v.string()),
        employerDocument: v.string(),
        cnoOrCaepf: v.optional(v.string()),
        employerName: v.string(),
        serviceLocation: v.optional(v.string()),
        createdAt: v.number(),
        legacyId: v.optional(v.string()),
      }),
      v.object({
        nsr: v.number(),
        recordType: v.literal("5"),
        recordedAt: v.number(),
        actorUserId: v.optional(v.string()),
        responsibleCpf: v.optional(v.string()),
        operation: v.union(v.literal("I"), v.literal("A"), v.literal("E")),
        userId: v.string(),
        cpf: v.string(),
        name: v.string(),
        createdAt: v.number(),
        legacyId: v.optional(v.string()),
      }),
      v.object({
        nsr: v.number(),
        recordType: v.literal("6"),
        recordedAt: v.number(),
        actorUserId: v.optional(v.string()),
        eventCode: v.union(v.literal("02"), v.literal("07"), v.literal("08")),
        // Observação de quem registrou (não vai no AFD).
        note: v.optional(v.string()),
        createdAt: v.number(),
        legacyId: v.optional(v.string()),
      })
    )
  )
    .index("by_nsr", ["nsr"])
    .index("by_recordType_and_nsr", ["recordType", "nsr"])
    .index("by_userId_and_nsr", ["userId", "nsr"])
    .index("by_created_at", ["createdAt"]),

  // Resumo diário por pessoa (só dias com marcação), recalculado a cada mudança.
  clockDays: defineTable({
    date: v.string(),
    userId: v.string(),
    personName: v.string(),
    projectId: v.optional(v.string()),
    projectName: v.optional(v.string()),
    firstPunchAt: v.number(),
    lastPunchAt: v.number(),
    lastKind: timeClockPunchRole,
    punchCount: v.number(),
    issueCount: v.optional(v.number()),
    updatedAt: v.number(),
    legacyId: v.optional(v.string()),
  })
    .index("by_date", ["date"])
    .index("by_user_and_date", ["userId", "date"]),

  // Histórico de qual horário vale para quem, a partir de `effectiveFrom`.
  clockScheduleChanges: defineTable({
    userId: v.optional(v.string()),
    effectiveFrom: v.string(),
    workScheduleId: v.optional(v.id("clockWorkSchedules")),
    schedule: v.optional(timeClockWorkSchedule),
    updatedAt: v.number(),
    updatedByUserId: v.optional(v.string()),
    legacyId: v.optional(v.string()),
  })
    .index("by_user_and_effective_from", ["userId", "effectiveFrom"])
    .index("by_work_schedule", ["workScheduleId"]),

  // Horários com nome: a semana atual de cada um.
  clockWorkSchedules: defineTable({
    name: v.string(),
    nameNormalized: v.string(),
    kind: timeClockWorkScheduleKind,
    active: v.boolean(),
    days: timeClockWeekSchedule,
    updatedAt: v.number(),
    updatedByUserId: v.optional(v.string()),
    legacyId: v.optional(v.string()),
  })
    .index("by_name_normalized", ["nameNormalized"])
    .index("by_legacy_id", ["legacyId"]),

  // Semana de um horário a partir de `effectiveFrom`.
  clockWorkScheduleVersions: defineTable({
    workScheduleId: v.id("clockWorkSchedules"),
    effectiveFrom: v.string(),
    days: timeClockWeekSchedule,
    updatedAt: v.number(),
    updatedByUserId: v.optional(v.string()),
    legacyId: v.optional(v.string()),
  }).index("by_work_schedule_and_effective_from", ["workScheduleId", "effectiveFrom"]),

  // Horário esquecido: informado pela pessoa no app ou incluído pelo RH.
  clockPunchRequests: defineTable({
    userId: v.string(),
    personName: v.string(),
    date: v.string(),
    role: timeClockDeclarableRole,
    minute: v.number(),
    origin: v.union(v.literal("app_prompt"), v.literal("app_manual"), v.literal("rh")),
    status: timeClockRequestStatus,
    note: v.optional(v.string()),
    clientPunchId: v.optional(v.string()),
    reviewedByUserId: v.optional(v.string()),
    reviewedAt: v.optional(v.number()),
    reviewNote: v.optional(v.string()),
    revision: v.optional(v.number()),
    createdAt: v.number(),
    legacyId: v.optional(v.string()),
  })
    .index("by_user_and_date", ["userId", "date"])
    .index("by_status_and_date", ["status", "date"])
    .index("by_user", ["userId"])
    .index("by_legacy_id", ["legacyId"]),

  // Tratamento do RH sobre uma marcação (vale o último de cada marcação).
  clockPunchAdjustments: defineTable({
    punchId: v.id("clockPunches"),
    userId: v.string(),
    date: v.string(),
    action: v.union(v.literal("set_role"), v.literal("set_aside"), v.literal("clear")),
    role: v.optional(timeClockDeclarableRole),
    reason: v.string(),
    byUserId: v.string(),
    byName: v.string(),
    createdAt: v.number(),
    legacyId: v.optional(v.string()),
  })
    .index("by_punch", ["punchId"])
    .index("by_user_and_date", ["userId", "date"])
    .index("by_legacy_id", ["legacyId"]),

  // Conferência do relógio do servidor com a Hora Legal Brasileira.
  clockServerTimeChecks: defineTable({
    checkedAt: v.number(),
    status: timeClockServerTimeStatus,
    source: v.optional(timeClockServerTimeSource),
    serverOffsetMs: v.optional(v.number()),
    uncertaintyMs: v.optional(v.number()),
    roundTripMs: v.optional(v.number()),
    error: v.optional(v.string()),
    legacyId: v.optional(v.string()),
  }).index("by_checked_at", ["checkedAt"]),

  // Estado do componente (key = "default"). Sem linha: instalação nova, grava
  // normalmente. "importing": a cópia dos registros do app está em andamento
  // e as gravações são recusadas até a conferência e a virada ("live").
  clockComponentState: defineTable({
    key: v.literal("default"),
    status: v.union(v.literal("importing"), v.literal("live")),
    startedAt: v.number(),
    // Empregador que entrou no hash da cadeia interna das marcações importadas.
    chainEmployerId: v.optional(v.string()),
    // Onde a importação está: a tabela atual (na ordem de IMPORT_TABLES), o
    // cursor da leitura dela no app e quantos registros de cada tabela entraram.
    // Gravados na mesma transação dos registros: um lote nunca entra duas vezes.
    importTable: v.optional(v.string()),
    importCursor: v.optional(v.union(v.string(), v.null())),
    importCounts: v.optional(v.record(v.string(), v.number())),
    verifiedAt: v.optional(v.number()),
    liveAt: v.optional(v.number()),
  }).index("by_key", ["key"]),
});
