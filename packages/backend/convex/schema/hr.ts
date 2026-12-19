import { defineTable } from "convex/server";
import { v } from "convex/values";
import {
  hrClockTables,
  timeClockOfflineClockCheck,
  timeClockOfflineClockEvidence,
} from "./hrClock";

// Funcionários, folha de pagamento, empréstimos, pensões e ponto.

export const employeeStatus = v.union(
  v.literal("active"),
  v.literal("on_leave"),
  v.literal("terminated")
);

export const employeePaymentMethod = v.union(
  v.literal("pix"),
  v.literal("tbi"),
  v.literal("other")
);

// Equipe do funcionário (ver @rlpapp/shared/rh/staffGroups). Cada equipe tem
// padrões próprios de benefícios na folha; cadastros antigos sem equipe são obra.
export const employeeStaffGroup = v.union(
  v.literal("obra"),
  v.literal("manutencao"),
  v.literal("escritorio")
);

// Vínculo do funcionário: CLT, sócio (pró-labore) ou PJ. Só CLT entra na folha.
// Ausente = CLT. EMPLOYMENT_TYPES no shared.
export const employeeEmploymentType = v.union(
  v.literal("clt"),
  v.literal("pro_labore"),
  v.literal("pj")
);

export const payrollRunStatus = v.union(
  v.literal("draft"),
  v.literal("closed")
);

// As quatro marcações da jornada. O papel de cada marcação não é gravado: é a
// leitura do dia (`@upcraft/ponto/pontoDay`), feita a partir da jornada, do
// que a pessoa respondeu no app e do tratamento do RH.
export const timeClockPunchKind = v.union(
  v.literal("entrada"),
  v.literal("almoco_saida"),
  v.literal("almoco_retorno"),
  v.literal("saida")
);

// Papel que a pessoa (no app) ou o RH podem dar a uma marcação.
export const timeClockDeclarableRole = v.union(
  v.literal("entrada"),
  v.literal("almoco_saida"),
  v.literal("almoco_retorno"),
  v.literal("saida"),
  v.literal("entrada_extra"),
  v.literal("saida_extra")
);

// Papel final na leitura do dia (inclui toque repetido e desconsiderada).
export const timeClockPunchRole = v.union(
  v.literal("entrada"),
  v.literal("almoco_saida"),
  v.literal("almoco_retorno"),
  v.literal("saida"),
  v.literal("entrada_extra"),
  v.literal("saida_extra"),
  v.literal("repetida"),
  v.literal("desconsiderada")
);

// Como o papel foi decidido (`RoleBasis` em `@upcraft/ponto/pontoDay`).
export const timeClockRoleBasis = v.union(
  v.literal("auto"),
  v.literal("employee"),
  v.literal("rh"),
  v.literal("pending"),
  v.literal("approved")
);

// Jornada de um dia em minutos desde 00:00 (Brasília), como a leitura do dia a
// usa: entrada, saída, duração do almoço (0 = sem intervalo) e a faixa em que
// ele acontece. Também é a forma da jornada antiga (`clockScheduleChanges.schedule`),
// uma só para todos os dias.
export const timeClockWorkSchedule = v.object({
  startMinute: v.number(),
  endMinute: v.number(),
  lunchMinutes: v.number(),
  lunchWindowStartMinute: v.number(),
  lunchWindowEndMinute: v.number(),
});

// Um dia de um horário (`@upcraft/ponto/workSchedules`): um período (sem
// intervalo) ou dois (Entrada 1 / Saída 1, Entrada 2 / Saída 2).
export const timeClockScheduleDay = v.object({
  periods: v.array(v.object({ startMinute: v.number(), endMinute: v.number() })),
  // Almoço livre: o horário do almoço varia, só a duração conta.
  freeLunch: v.boolean(),
});

// A semana de um horário: 7 posições como `Date#getDay()` (0 = domingo);
// `null` = folga.
export const timeClockWeekSchedule = v.array(v.union(timeClockScheduleDay, v.null()));

export const timeClockWorkScheduleKind = v.literal("weekly");

export const timeClockRequestStatus = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("rejected"),
  v.literal("canceled")
);

// Alertas da marcação (ver @upcraft/ponto/punchFlags): o que fugiu da regra.
// A marcação é registrada mesmo assim, com o horário real.
export const timeClockPunchFlag = v.union(
  v.literal("no_location"),
  v.literal("no_photo"),
  v.literal("photo_stale"),
  v.literal("device_clock"),
  v.literal("offline_late"),
  v.literal("repeated")
);

// Resultado da checagem da posição contra as cercas das obras.
export const timeClockGeofenceStatus = v.union(
  v.literal("not_controlled"),
  v.literal("inside"),
  v.literal("outside")
);

export const hrTables = {
  employees: defineTable({
    code: v.optional(v.string()),
    name: v.string(),
    nameNormalized: v.string(),
    cpf: v.optional(v.string()),
    cpfNormalized: v.optional(v.string()),
    // Ausente nos cadastros anteriores à equipe: tratado como "obra".
    staffGroup: v.optional(employeeStaffGroup),
    jobTitle: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    hiredAt: v.optional(v.number()),
    notes: v.optional(v.string()),
    status: employeeStatus,
    archivedAt: v.optional(v.number()),
    archivedByUserId: v.optional(v.id("users")),
    paymentMethod: employeePaymentMethod,
    pixKey: v.optional(v.string()),
    baseSalaryCents: v.number(),
    receivesFoodBasket: v.boolean(),
    dailyTransitCents: v.number(),
    defaultTransportFoodDays: v.number(),
    // Login do funcionário (no máximo uma ficha não arquivada por usuário).
    // Todo funcionário ativo deve ter um; um usuário pode não ter ficha. O
    // CPF, a admissão e o cargo da ficha vão para o ponto desse usuário
    // (`model/hr/employeeLogin.ts`): o ponto não guarda cópia editável.
    userId: v.optional(v.id("users")),
    // Documentos e vínculo (o que a folha da Diretoria controla).
    // PIS/PASEP/NIT, só dígitos (11).
    pis: v.optional(v.string()),
    rg: v.optional(v.string()),
    ctpsNumber: v.optional(v.string()),
    ctpsSeries: v.optional(v.string()),
    // Sigla da UF de emissão da CTPS.
    ctpsState: v.optional(v.string()),
    employmentType: v.optional(employeeEmploymentType),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
    createdByUserId: v.optional(v.id("users")),
    updatedByUserId: v.optional(v.id("users")),
  })
    .index("by_name_normalized", ["nameNormalized"])
    .index("by_code", ["code"])
    .index("by_cpf_normalized", ["cpfNormalized"])
    .index("by_status", ["status"])
    .index("by_email", ["email"])
    .index("by_user", ["userId"]),
  payrollRuns: defineTable({
    year: v.number(),
    paymentMonth: v.number(),
    referenceYear: v.number(),
    referenceMonth: v.number(),
    paymentDay: v.number(),
    status: payrollRunStatus,
    mealVoucherPerDayCents: v.number(),
    foodBasketCents: v.number(),
    defaultDailyTransitCents: v.number(),
    defaultTransportFoodDays: v.number(),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
    createdByUserId: v.optional(v.id("users")),
    updatedByUserId: v.optional(v.id("users")),
    closedAt: v.optional(v.number()),
    closedByUserId: v.optional(v.id("users")),
  }).index("by_year_and_payment_month", ["year", "paymentMonth"]),
  payrollLines: defineTable({
    runId: v.id("payrollRuns"),
    employeeId: v.id("employees"),
    code: v.optional(v.string()),
    name: v.string(),
    jobTitle: v.optional(v.string()),
    baseSalaryCents: v.number(),
    paymentMethod: employeePaymentMethod,
    earningsCents: v.number(),
    deductionsCents: v.number(),
    foodBasketEnabled: v.boolean(),
    transportFoodDays: v.number(),
    dailyTransitCents: v.number(),
    supplementCents: v.number(),
    thirteenthFirstCents: v.number(),
    thirteenthSecondCents: v.number(),
    manualLoanDeductionCents: v.number(),
    awayNotes: v.optional(v.string()),
    notes: v.optional(v.string()),
    paid: v.boolean(),
    paidAt: v.optional(v.number()),
    paidByUserId: v.optional(v.id("users")),
    mealVoucherCents: v.number(),
    transitVoucherCents: v.number(),
    foodBasketCents: v.number(),
    scheduledLoanDeductionCents: v.number(),
    totalLoanDeductionCents: v.number(),
    totalPaymentCents: v.number(),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
  })
    .index("by_run", ["runId"])
    .index("by_employee", ["employeeId"])
    .index("by_run_and_employee", ["runId", "employeeId"]),
  employeeLoans: defineTable({
    employeeId: v.id("employees"),
    totalCents: v.number(),
    installmentCount: v.number(),
    installmentCents: v.number(),
    startYear: v.number(),
    startMonth: v.number(),
    description: v.optional(v.string()),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
    createdByUserId: v.optional(v.id("users")),
    updatedByUserId: v.optional(v.id("users")),
  }).index("by_employee", ["employeeId"]),
  // Pensão alimentícia: pagamento mensal a um beneficiário (ex-cônjuge, filho)
  // por conta de um funcionário. É uma linha própria da folha, paga direto ao
  // beneficiário, com valor que pode mudar mês a mês. Não se mistura com a
  // linha do funcionário: não entra nos descontos nem no total dele (a
  // retenção oficial fica no holerite da contabilidade).
  employeeAlimonies: defineTable({
    employeeId: v.id("employees"),
    beneficiaryName: v.string(),
    // Valor padrão ao abrir um mês sem histórico; a folha ajusta por mês.
    amountCents: v.number(),
    paymentMethod: employeePaymentMethod,
    pixKey: v.optional(v.string()),
    notes: v.optional(v.string()),
    archivedAt: v.optional(v.number()),
    archivedByUserId: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
    createdByUserId: v.optional(v.id("users")),
    updatedByUserId: v.optional(v.id("users")),
  }).index("by_employee", ["employeeId"]),
  payrollAlimonyLines: defineTable({
    runId: v.id("payrollRuns"),
    alimonyId: v.id("employeeAlimonies"),
    employeeId: v.id("employees"),
    // Snapshots do mês, como nas linhas de funcionário.
    employeeName: v.string(),
    beneficiaryName: v.string(),
    amountCents: v.number(),
    paymentMethod: employeePaymentMethod,
    pixKey: v.optional(v.string()),
    notes: v.optional(v.string()),
    paid: v.boolean(),
    paidAt: v.optional(v.number()),
    paidByUserId: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
  })
    .index("by_run", ["runId"])
    .index("by_alimony", ["alimonyId"])
    .index("by_run_and_alimony", ["runId", "alimonyId"]),

  // --- RH: Ponto ---
  //
  // Cada marcação é de um usuário do app com a permissão `ponto.registrar`,
  // feita pelo app RLP com foto e/ou localização. A obra vem da cerca
  // (`projects.geofence`) que contém a posição. O cadastro de funcionários
  // (`employees`) é só da folha e não participa do ponto.
  // Singleton (key = "default"): preferências do módulo de ponto.
  clockSettings: defineTable({
    key: v.literal("default"),
    // Custo estimado de um homem-dia (para o relatório mensal).
    manDayCostCents: v.number(),
    photoRequired: v.boolean(),
    locationRequired: v.boolean(),
    // Janela (min) em que uma nova marcação do mesmo usuário é recusada.
    duplicateWindowMinutes: v.number(),
    // Até quantos dias atrás a pessoa informa um horário esquecido (3 a 7);
    // ausente = padrão (`MISSED_REQUEST_MAX_AGE_DAYS_DEFAULT`).
    missedRequestMaxAgeDays: v.optional(v.number()),
    // Lembretes por push ("HH:MM" em Brasília; ausente = desligado): quem
    // ainda não marcou a entrada e quem deixou o dia sem saída.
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
        // Local da prestação do serviço ou endereço do estabelecimento (registro
        // "2" do AFD; no comprovante, quando a marcação não é numa obra).
        serviceLocation: v.optional(v.string()),
        // Registro do programa no INPI (REP-P); sem ele os arquivos não são oficiais.
        inpiNumber: v.optional(v.string()),
        // Desenvolvedor do programa; ausente = o próprio empregador.
        developerDocument: v.optional(v.string()),
        developerName: v.optional(v.string()),
        developerEmail: v.optional(v.string()),
      })
    ),
    updatedAt: v.number(),
    updatedByUserId: v.optional(v.id("users")),
  }).index("by_key", ["key"]),
  // CPF de quem bate ponto (vai no AFD e no AEJ). O ponto é do usuário do
  // app, que não tem CPF no cadastro; o RH informa aqui.
  clockPersonCpfs: defineTable({
    userId: v.id("users"),
    // Só dígitos (11).
    cpf: v.string(),
    // Até qual _creationTime de marcação ou pedido este CPF vale (ausente = atual).
    through: v.optional(v.number()),
    updatedAt: v.number(),
    updatedByUserId: v.id("users"),
  })
    .index("by_user_and_through", ["userId", "through"])
    .index("by_through", ["through"])
    .index("by_cpf", ["cpf"]),
  // Admissão e cargo de quem bate ponto (vão no espelho de ponto). O RH
  // informa aqui; sem eles, o espelho usa os do cadastro da folha com o mesmo
  // CPF do ponto (`employees.cpfNormalized`), sem vínculo gravado.
  clockPersonDetails: defineTable({
    userId: v.id("users"),
    // "YYYY-MM-DD".
    admissionDate: v.optional(v.string()),
    jobTitle: v.optional(v.string()),
    updatedAt: v.number(),
    updatedByUserId: v.id("users"),
  }).index("by_user", ["userId"]),
  // Contadores monotônicos do ponto. "nsr": o NSR do REP-P, uma sequência só
  // para as marcações (`clockPunches`) e os eventos da ARP (`clockRepEvents`).
  timeClockCounters: defineTable({
    key: v.string(),
    value: v.number(),
  }).index("by_key", ["key"]),
  // Uma linha por marcação.
  clockPunches: defineTable({
    userId: v.id("users"),
    // Nome do usuário no momento da marcação (vai no comprovante).
    personName: v.string(),
    // Chave de idempotência gerada no aparelho (reenvio da fila offline).
    clientPunchId: v.string(),
    // Dia civil em Brasília ("YYYY-MM-DD").
    date: v.string(),
    // Horário oficial, atribuído pelo servidor (offline: o do aparelho).
    punchedAt: v.number(),
    // "HH:MM" em Brasília.
    timeLabel: v.string(),
    // Legado: posição e tipo pela ordem no dia, gravados até existir a leitura
    // do dia. Não são mais gravados nem lidos (o papel vem de `pontoDay`).
    sequence: v.optional(v.number()),
    kind: v.optional(timeClockPunchKind),
    // O que a pessoa respondeu no app na hora (ex.: "saio e volto"). Gravado
    // só na criação, como a própria marcação.
    declaredRole: v.optional(timeClockDeclarableRole),
    // Horários esquecidos enviados junto que não conferiam e ficaram de fora
    // (o reenvio da fila offline devolve o mesmo aviso).
    missedNotSent: v.optional(v.number()),
    // Dia ("YYYY-MM-DD") desses horários: o da captura, que pode ser o anterior
    // ao da marcação quando ela chega depois da meia-noite.
    missedFor: v.optional(v.string()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    accuracyMeters: v.optional(v.number()),
    photoStorageId: v.optional(v.id("_storage")),
    // Obra da cerca que contém a posição ou, fora de todas, a mais próxima
    // (`geofenceStatus` diz qual dos dois).
    projectId: v.optional(v.id("projects")),
    projectName: v.optional(v.string()),
    geofenceStatus: timeClockGeofenceStatus,
    // Relógio do aparelho no toque em "Registrar ponto".
    capturedAt: v.number(),
    offline: v.boolean(),
    deviceModel: v.optional(v.string()),
    appVersion: v.optional(v.string()),
    // Alertas da marcação (sem foto, sem localização, relógio divergente...).
    flags: v.optional(v.array(timeClockPunchFlag)),
    // NSR (sequência única com `clockRepEvents`) e hash da cadeia interna.
    nsr: v.number(),
    hash: v.string(),
    // Registro "7" do AFD, gravado na marcação (Anexo IX, item 10): o CPF que
    // a pessoa tinha (ausente = sem CPF cadastrado; zeros no AFD), a hora da
    // gravação no servidor e o hash SHA-256 legal, encadeado ao `afdHash` da
    // marcação de NSR anterior. É o hash do comprovante. Nas marcações de antes
    // do REP-P os três vêm da migração `backfillPunchAfdHashes`; `afdHash`
    // ausente = ainda não calculado.
    cpf: v.optional(v.string()),
    recordedAt: v.optional(v.number()),
    afdHash: v.optional(v.string()),
    // Cadeia: com `hashVersion` 2, o hash cobre o conteúdo da marcação e o
    // hash da marcação de NSR anterior (`prevHash`), então mudar ou apagar
    // uma marcação quebra a cadeia. Sem versão: hash antigo, só do NSR,
    // pessoa e horário.
    hashVersion: v.optional(v.literal(2)),
    prevHash: v.optional(v.string()),
    // Só nas marcações sem internet: a referência de horário que o app mandou
    // (ausente nas versões antigas) e a conferência do relógio do aparelho
    // feita na chegada (`schema/hrClock.ts`). Informação ao lado da marcação:
    // a hora dela continua a do aparelho.
    clockEvidence: v.optional(timeClockOfflineClockEvidence),
    clockCheck: v.optional(timeClockOfflineClockCheck),
  })
    .index("by_nsr", ["nsr"])
    .index("by_user", ["userId"])
    .index("by_date", ["date"])
    .index("by_user_and_date", ["userId", "date"])
    .index("by_client_punch_id", ["clientPunchId"]),
  // ARP (Armazenamento de Registro de Ponto, Anexo IX, itens 6.1 a 6.4): as
  // operações do REP-P que não são marcação, cada uma com o NSR seguinte da
  // mesma sequência das marcações. Nunca mudam nem são apagadas. Viram os
  // registros "2", "5" e "6" do AFD.
  clockRepEvents: defineTable(
    v.union(
      v.object({
        nsr: v.number(),
        // Registro "2": inclusão ou alteração da identificação do empregador.
        recordType: v.literal("2"),
        recordedAt: v.number(),
        // Quem fez a operação; ausente = o sistema (migração).
        actorUserId: v.optional(v.id("users")),
        // CPF do responsável no ponto (só dígitos), quando ele tem; senão, zeros.
        responsibleCpf: v.optional(v.string()),
        employerDocument: v.string(),
        cnoOrCaepf: v.optional(v.string()),
        employerName: v.string(),
        serviceLocation: v.optional(v.string()),
      }),
      v.object({
        nsr: v.number(),
        // Registro "5": inclusão (I), alteração (A) ou exclusão (E) de empregado
        // no REP (liberar ou retirar a marcação, trocar CPF ou nome).
        recordType: v.literal("5"),
        recordedAt: v.number(),
        actorUserId: v.optional(v.id("users")),
        responsibleCpf: v.optional(v.string()),
        operation: v.union(v.literal("I"), v.literal("A"), v.literal("E")),
        userId: v.id("users"),
        cpf: v.string(),
        name: v.string(),
      }),
      v.object({
        nsr: v.number(),
        // Registro "6": evento sensível ("02" retorno de energia, "07"
        // disponibilidade e "08" indisponibilidade de serviço).
        recordType: v.literal("6"),
        recordedAt: v.number(),
        actorUserId: v.optional(v.id("users")),
        eventCode: v.union(v.literal("02"), v.literal("07"), v.literal("08")),
        // Observação de quem registrou (não vai no AFD).
        note: v.optional(v.string()),
      })
    )
  )
    .index("by_nsr", ["nsr"])
    .index("by_recordType_and_nsr", ["recordType", "nsr"])
    .index("by_userId_and_nsr", ["userId", "nsr"]),
  // Resumo diário por usuário (só dias com marcação), recalculado a cada
  // marcação. Base do relatório mensal de homem-dia.
  clockDays: defineTable({
    date: v.string(),
    userId: v.id("users"),
    personName: v.string(),
    // Obra do dia: a da primeira marcação dentro de uma cerca.
    projectId: v.optional(v.id("projects")),
    projectName: v.optional(v.string()),
    firstPunchAt: v.number(),
    lastPunchAt: v.number(),
    lastKind: timeClockPunchRole,
    punchCount: v.number(),
    // Pendências que pedem o RH (marcação faltando, a mais, horário informado).
    issueCount: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_date", ["date"])
    .index("by_user_and_date", ["userId", "date"]),
  // Histórico de qual horário vale para quem: cada linha vale a partir de
  // `effectiveFrom` ("YYYY-MM-DD"), para os dias anteriores continuarem lidos
  // pelo horário da época. Sem `userId`, é o horário padrão da empresa; com
  // `userId`, o da pessoa (sem `workScheduleId` nem `schedule`, volta a valer o
  // padrão). `schedule` é a jornada antiga (uma só para todos os dias), de
  // antes dos horários: as linhas antigas ficam e continuam lidas assim.
  clockScheduleChanges: defineTable({
    userId: v.optional(v.id("users")),
    effectiveFrom: v.string(),
    workScheduleId: v.optional(v.id("clockWorkSchedules")),
    schedule: v.optional(timeClockWorkSchedule),
    updatedAt: v.number(),
    updatedByUserId: v.optional(v.id("users")),
  })
    .index("by_user_and_effective_from", ["userId", "effectiveFrom"])
    .index("by_work_schedule", ["workScheduleId"]),
  // Horários com nome ("Horário Comercial Obra"): a semana atual de cada um.
  // Quem segue cada horário está em `clockScheduleChanges`; as semanas de
  // antes de cada mudança, em `clockWorkScheduleVersions`.
  clockWorkSchedules: defineTable({
    name: v.string(),
    nameNormalized: v.string(),
    kind: timeClockWorkScheduleKind,
    active: v.boolean(),
    days: timeClockWeekSchedule,
    updatedAt: v.number(),
    updatedByUserId: v.optional(v.id("users")),
  }).index("by_name_normalized", ["nameNormalized"]),
  // Semana de um horário a partir de `effectiveFrom`: mudar os horários vale
  // de hoje em diante e os dias anteriores seguem lidos pela semana da época.
  // Duas mudanças no mesmo dia: a última substitui a anterior.
  clockWorkScheduleVersions: defineTable({
    workScheduleId: v.id("clockWorkSchedules"),
    effectiveFrom: v.string(),
    days: timeClockWeekSchedule,
    updatedAt: v.number(),
    updatedByUserId: v.optional(v.id("users")),
  }).index("by_work_schedule_and_effective_from", ["workScheduleId", "effectiveFrom"]),
  // Horário esquecido: informado pela pessoa no app (o RH aprova) ou incluído
  // pelo RH. Nunca vira uma marcação: aparece no espelho como horário
  // informado, separado das marcações registradas.
  clockPunchRequests: defineTable({
    userId: v.id("users"),
    personName: v.string(),
    date: v.string(),
    role: timeClockDeclarableRole,
    // Minutos desde 00:00 (Brasília) do horário informado.
    minute: v.number(),
    origin: v.union(v.literal("app_prompt"), v.literal("app_manual"), v.literal("rh")),
    status: timeClockRequestStatus,
    note: v.optional(v.string()),
    // Marcação junto com a qual o horário foi informado (pergunta do app).
    clientPunchId: v.optional(v.string()),
    reviewedByUserId: v.optional(v.id("users")),
    reviewedAt: v.optional(v.number()),
    reviewNote: v.optional(v.string()),
    // Sobe a cada mudança de horário; o RH decide sobre a revisão que viu.
    revision: v.optional(v.number()),
  })
    .index("by_user_and_date", ["userId", "date"])
    .index("by_status_and_date", ["status", "date"])
    .index("by_user", ["userId"]),
  // Tratamento do RH sobre uma marcação: mudar o papel, desconsiderar ou
  // voltar à leitura automática. A marcação nunca muda; vale o último
  // tratamento de cada marcação, e todos ficam guardados.
  clockPunchAdjustments: defineTable({
    punchId: v.id("clockPunches"),
    userId: v.id("users"),
    date: v.string(),
    action: v.union(v.literal("set_role"), v.literal("set_aside"), v.literal("clear")),
    role: v.optional(timeClockDeclarableRole),
    reason: v.string(),
    byUserId: v.id("users"),
    byName: v.string(),
  })
    .index("by_punch", ["punchId"])
    .index("by_user_and_date", ["userId", "date"]),
  // Localização em serviço: a última posição de quem está trabalhando e tem a
  // permissão `ponto.localizacao`. Uma linha por pessoa, só enquanto ela está
  // em serviço: nasce quando o app abre o compartilhamento depois de uma
  // entrada, é sobrescrita a cada envio e some na saída, no almoço ou no
  // prazo (`expiresAt`). Não há histórico de posições.
  clockLiveLocations: defineTable({
    userId: v.id("users"),
    // Dia civil em Brasília ("YYYY-MM-DD") do compartilhamento.
    date: v.string(),
    // SHA-256 do token que o app usa nos envios em segundo plano.
    tokenHash: v.string(),
    startedAt: v.number(),
    // Prazo: 6 h depois da marcação que abriu, sem passar da meia-noite.
    expiresAt: v.number(),
    // Última posição recebida (ausentes até o primeiro envio).
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    accuracyMeters: v.optional(v.number()),
    // Relógio do aparelho na leitura e o do servidor na chegada.
    capturedAt: v.optional(v.number()),
    receivedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_token_hash", ["tokenHash"]),
  // Ciência do aviso de localização em serviço: uma linha por pessoa e versão
  // do aviso (`LIVE_LOCATION_NOTICE_VERSION`). Nunca é apagada: é a prova de
  // que a pessoa foi informada antes de o compartilhamento começar.
  clockLocationNotices: defineTable({
    userId: v.id("users"),
    personName: v.string(),
    version: v.number(),
    acknowledgedAt: v.number(),
    deviceModel: v.optional(v.string()),
    appVersion: v.optional(v.string()),
  }).index("by_user_and_version", ["userId", "version"]),
  ...hrClockTables,
};
