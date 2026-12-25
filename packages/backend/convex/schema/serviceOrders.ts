import { defineTable } from "convex/server";
import { v } from "convex/values";
import { externalRefFields } from "./externalRef";

// Ordens de serviço (OS) de manutenção: a visita ao cliente, os formulários que
// o técnico preenche, a conversa com o escritório e os planos de PMOC.

export const serviceOrderType = v.union(
  v.literal("preventive"),
  v.literal("corrective"),
  v.literal("call"),
  v.literal("pmoc"),
  v.literal("installation"),
  v.literal("technical_visit"),
  v.literal("equipment_analysis")
);

export const serviceOrderStatus = v.union(
  v.literal("scheduled"),
  v.literal("in_progress"),
  v.literal("completed"),
  v.literal("canceled")
);

export const serviceOrderOutcome = v.union(
  v.literal("done"),
  v.literal("pending"),
  v.literal("return_needed")
);

export const formQuestion = v.object({
  id: v.string(),
  label: v.string(),
  kind: v.union(
    v.literal("text"),
    v.literal("long_text"),
    v.literal("number"),
    v.literal("yes_no"),
    v.literal("choice"),
    v.literal("multi_choice"),
    v.literal("photo")
  ),
  required: v.boolean(),
  options: v.optional(v.array(v.string())),
});

export const formAnswer = v.object({
  questionId: v.string(),
  text: v.optional(v.string()),
  options: v.optional(v.array(v.string())),
  photoIds: v.optional(v.array(v.id("_storage"))),
});

// Hora e posição do aparelho. Sem posição quando o GPS não respondeu.
export const visitPoint = v.object({
  at: v.number(),
  lat: v.optional(v.number()),
  lng: v.optional(v.number()),
  accuracy: v.optional(v.number()),
});

// Assinatura como traço vetorial (`d` de um <path> SVG), para caber no
// registro e sair nítida na impressão.
export const signature = v.object({
  path: v.string(),
  width: v.number(),
  height: v.number(),
  name: v.optional(v.string()),
});

// Problema que o técnico achou na visita, para virar orçamento de reparo.
export const visitProblem = v.object({
  description: v.string(),
  // Qual máquina, como o técnico a identificou.
  equipment: v.optional(v.string()),
  // O equipamento está parado: o reparo é urgente.
  stopped: v.boolean(),
  photoIds: v.array(v.id("_storage")),
});

export const repairQuoteItem = v.object({
  description: v.string(),
  quantity: v.number(),
  unit: v.string(),
  // Preço de venda; `null` enquanto o escritório não pôs preço.
  unitCents: v.union(v.number(), v.null()),
});

export const reportChannel = v.union(v.literal("whatsapp"), v.literal("email"));

export const reportSent = v.object({
  at: v.number(),
  byUserId: v.id("users"),
  channel: reportChannel,
  to: v.optional(v.string()),
});

export const maintenanceFrequency = v.union(
  v.literal("monthly"),
  v.literal("bimonthly"),
  v.literal("quarterly"),
  v.literal("four_monthly"),
  v.literal("semiannual"),
  v.literal("annual")
);

export const pmocActivity = v.object({
  id: v.string(),
  label: v.string(),
  frequency: maintenanceFrequency,
});

export const pmocActivityResult = v.object({
  activityId: v.string(),
  label: v.string(),
  result: v.union(v.literal("yes"), v.literal("no"), v.literal("na")),
});

export const customerRequestStatus = v.union(
  v.literal("open"),
  v.literal("scheduled"),
  v.literal("closed")
);

export const serviceOrdersTables = {
  // Formulário da visita. As perguntas não mudam depois de criadas: editar cria
  // outra linha e arquiva esta, então a OS que aponta para cá guarda exatamente
  // o que o técnico respondeu.
  serviceOrderForms: defineTable({
    name: v.string(),
    // Tipos de OS em que o formulário já vem escolhido.
    defaultForTypes: v.array(serviceOrderType),
    questions: v.array(formQuestion),
    active: v.boolean(),
    createdByUserId: v.id("users"),
    createdAt: v.number(),
    archivedAt: v.optional(v.number()),
  }).index("by_active", ["active"]),

  // Local: o prédio, a loja ou o andar que recebe manutenção. Existe com ou sem
  // obra; a obra que o entregou aponta para cá (`projects.maintenanceSiteId`).
  maintenanceSites: defineTable({
    customerId: v.id("customers"),
    name: v.string(),
    address: v.optional(v.string()),
    // Orientações para o técnico (portaria, horário, com quem falar). Internas.
    notes: v.optional(v.string()),
    active: v.boolean(),
    // Check-in da última visita concluída.
    lastVisitAt: v.optional(v.number()),
    createdByUserId: v.id("users"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_customerId", ["customerId"])
    .index("by_active", ["active"]),

  serviceOrders: defineTable({
    number: v.number(),
    // Identificador gerado no aparelho: reenviar a mesma visita não duplica.
    clientId: v.optional(v.string()),
    type: serviceOrderType,
    status: serviceOrderStatus,
    // O técnico pode atender um cliente ainda sem cadastro: fica só o nome até
    // o escritório vincular.
    customerId: v.optional(v.id("customers")),
    customerName: v.string(),
    // Local da visita e o nome dele no dia. Sem local: cliente digitado em campo,
    // ou cliente com vários locais em que ninguém disse qual.
    siteId: v.optional(v.id("maintenanceSites")),
    siteName: v.optional(v.string()),
    address: v.optional(v.string()),
    description: v.optional(v.string()),
    technicianId: v.optional(v.id("users")),
    // Quem atendeu, numa visita trazida de outro sistema por alguém sem usuário aqui.
    importedTechnician: v.optional(v.string()),
    scheduledFor: v.optional(v.number()),
    // Data que ordena as listas: a do check-in ou, antes dele, a agendada.
    date: v.number(),
    checkIn: v.optional(visitPoint),
    checkOut: v.optional(visitPoint),
    formId: v.optional(v.id("serviceOrderForms")),
    answers: v.optional(v.array(formAnswer)),
    report: v.optional(v.string()),
    outcome: v.optional(serviceOrderOutcome),
    problems: v.optional(v.array(visitProblem)),
    pendingNote: v.optional(v.string()),
    // true: terminou com pendência que o escritório ainda não resolveu.
    pendingOpen: v.boolean(),
    pendingResolvedAt: v.optional(v.number()),
    pendingResolvedByUserId: v.optional(v.id("users")),
    technicianSignature: v.optional(signature),
    customerSignature: v.optional(signature),
    // Visita agendada sozinha: o plano de PMOC ou a rotina de preventiva que a
    // criou e o mês a que ela responde ("2026-12").
    planId: v.optional(v.id("maintenancePlans")),
    routineId: v.optional(v.id("maintenanceRoutines")),
    competence: v.optional(v.string()),
    // OS aberta quando o cliente aprovou este orçamento de reparo.
    repairQuoteId: v.optional(v.id("repairQuotes")),
    // Link do relatório para o cliente: quem tem o token abre sem entrar no app.
    reportToken: v.optional(v.string()),
    // Quando alguém do escritório disse que mandou, por onde e para quem.
    reportSent: v.optional(reportSent),
    canceledAt: v.optional(v.number()),
    cancelReason: v.optional(v.string()),
    createdByUserId: v.id("users"),
    createdAt: v.number(),
    updatedAt: v.number(),
    // Visita do histórico do Auvo: o número da tarefa lá.
    ...externalRefFields,
  })
    .index("by_number", ["number"])
    .index("by_externalSource_and_externalId", ["externalSource", "externalId"])
    .index("by_clientId", ["clientId"])
    .index("by_date", ["date"])
    .index("by_technicianId_and_status_and_date", ["technicianId", "status", "date"])
    .index("by_customerId_and_date", ["customerId", "date"])
    .index("by_siteId_and_date", ["siteId", "date"])
    .index("by_pendingOpen_and_date", ["pendingOpen", "date"])
    .index("by_planId_and_competence", ["planId", "competence"])
    .index("by_routineId_and_competence", ["routineId", "competence"])
    .index("by_reportToken", ["reportToken"]),

  // Orçamento de reparo, sempre de uma visita: o técnico relata o problema, o
  // escritório põe preço, o cliente aprova pelo link e a OS do reparo se abre.
  // A situação é calculada dos fatos (`repairQuoteStatus`), nunca gravada.
  repairQuotes: defineTable({
    number: v.number(),
    orderId: v.id("serviceOrders"),
    customerId: v.optional(v.id("customers")),
    customerName: v.string(),
    address: v.optional(v.string()),
    // O que o cliente lê sobre o problema e as fotos que ele vê.
    problem: v.string(),
    photoIds: v.array(v.id("_storage")),
    // Copiado do problema: equipamento parado vai para o topo da fila.
    stopped: v.boolean(),
    items: v.array(repairQuoteItem),
    // Prazo, garantia e pagamento, como o cliente lê.
    terms: v.optional(v.string()),
    validDays: v.number(),
    // Quem do escritório responde pelo orçamento: o último que mexeu nele.
    ownerId: v.optional(v.id("users")),
    // Link de aprovação: quem tem o token abre sem entrar no app.
    token: v.optional(v.string()),
    validUntil: v.optional(v.number()),
    sent: v.optional(reportSent),
    decision: v.optional(
      v.object({
        at: v.number(),
        approved: v.boolean(),
        name: v.string(),
        reason: v.optional(v.string()),
        // Preenchido quando o escritório registrou a resposta; ausente: pelo link.
        byUserId: v.optional(v.id("users")),
      })
    ),
    repairOrderId: v.optional(v.id("serviceOrders")),
    discardedAt: v.optional(v.number()),
    createdByUserId: v.id("users"),
    createdAt: v.number(),
    // Muda a cada edição: o cliente só aprova a versão que está vendo.
    updatedAt: v.number(),
  })
    .index("by_number", ["number"])
    .index("by_orderId", ["orderId"])
    .index("by_customerId", ["customerId"])
    .index("by_token", ["token"]),

  // Onde fica cada endereço visitado, para ordenar o dia do técnico pela rota.
  // Vem do GPS do check-in ou, antes da primeira visita, da busca do endereço.
  visitPlaces: defineTable({
    // O endereço da OS em minúsculas e com espaços simples (`placeKey`).
    key: v.string(),
    address: v.string(),
    status: v.union(
      v.literal("queued"),
      v.literal("found"),
      v.literal("not_found"),
      v.literal("failed")
    ),
    source: v.optional(v.union(v.literal("visit"), v.literal("address"))),
    lat: v.optional(v.number()),
    lng: v.optional(v.number()),
    // A busca chegou à rua (ou ao bairro), não ao número.
    approximate: v.optional(v.boolean()),
    checkedAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_status", ["status"]),

  // Conversa da OS entre o escritório e o técnico.
  serviceOrderMessages: defineTable({
    orderId: v.id("serviceOrders"),
    authorId: v.id("users"),
    text: v.string(),
    createdAt: v.number(),
  }).index("by_orderId", ["orderId"]),

  // Plano de PMOC de uma unidade do cliente. As visitas mensais (OS) saem dele.
  maintenancePlans: defineTable({
    customerId: v.id("customers"),
    siteId: v.optional(v.id("maintenanceSites")),
    // Unidade atendida (loja, andar, bloco).
    name: v.string(),
    address: v.optional(v.string()),
    // Vigência, em competências ("2026-12"), inclusive.
    startCompetence: v.string(),
    endCompetence: v.string(),
    // Dia do mês em que a visita é agendada (1 a 28).
    visitDay: v.number(),
    technicianId: v.optional(v.id("users")),
    // Responsável técnico pelo plano (Portaria 3.523/98, art. 6º).
    responsibleName: v.string(),
    responsibleRegistry: v.string(),
    responsibleArt: v.optional(v.string()),
    activities: v.array(pmocActivity),
    notes: v.optional(v.string()),
    active: v.boolean(),
    createdByUserId: v.id("users"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_active", ["active"])
    .index("by_customerId", ["customerId"])
    .index("by_siteId", ["siteId"]),

  // Equipamento coberto por um plano de PMOC.
  maintenancePlanEquipment: defineTable({
    planId: v.id("maintenancePlans"),
    // A mesma máquina na obra em que a RLP a instalou.
    projectEquipmentId: v.optional(v.id("projectEquipment")),
    // Identificação na etiqueta ou no contrato ("AC-01").
    tag: v.string(),
    description: v.string(),
    // Ambiente climatizado que ele atende.
    environment: v.optional(v.string()),
    capacity: v.optional(v.string()),
    active: v.boolean(),
    createdAt: v.number(),
  }).index("by_planId", ["planId"]),

  // O que foi conferido num equipamento numa visita de PMOC, com os nomes como
  // estavam no dia.
  serviceOrderEquipmentChecks: defineTable({
    orderId: v.id("serviceOrders"),
    equipmentId: v.id("maintenancePlanEquipment"),
    equipmentLabel: v.string(),
    environment: v.optional(v.string()),
    results: v.array(pmocActivityResult),
    note: v.optional(v.string()),
    photoIds: v.array(v.id("_storage")),
  }).index("by_orderId", ["orderId"]),

  // Rotina de preventiva: a visita que se repete num cliente fora do PMOC.
  maintenanceRoutines: defineTable({
    customerId: v.id("customers"),
    siteId: v.optional(v.id("maintenanceSites")),
    // Unidade ou serviço, quando o cliente tem mais de uma rotina.
    name: v.optional(v.string()),
    address: v.optional(v.string()),
    notes: v.optional(v.string()),
    frequency: maintenanceFrequency,
    visitDay: v.number(),
    technicianId: v.optional(v.id("users")),
    startCompetence: v.string(),
    // Último mês do contrato; ausente: sem prazo.
    endCompetence: v.optional(v.string()),
    active: v.boolean(),
    // Check-in da última visita concluída.
    lastVisitAt: v.optional(v.number()),
    createdByUserId: v.id("users"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_active", ["active"])
    .index("by_customerId", ["customerId"])
    .index("by_siteId", ["siteId"]),

  // Página do cliente: o link que abre, sem login, as visitas, o PMOC e os
  // pedidos de um cliente. Um por pessoa que recebe, para desativar só o dela.
  customerLinks: defineTable({
    customerId: v.id("customers"),
    // O link só mostra este local; ausente: todos os do cliente.
    siteId: v.optional(v.id("maintenanceSites")),
    // Para quem foi ("Carlos, síndico").
    label: v.string(),
    token: v.string(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    lastOpenedAt: v.optional(v.number()),
    createdByUserId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_token", ["token"])
    .index("by_customerId", ["customerId"]),

  // Pedido que o cliente fez pela página dele. O escritório abre uma OS ou
  // encerra com uma resposta, que o cliente lê na mesma página.
  customerRequests: defineTable({
    linkId: v.id("customerLinks"),
    customerId: v.id("customers"),
    siteId: v.optional(v.id("maintenanceSites")),
    contactName: v.string(),
    contactPhone: v.string(),
    text: v.string(),
    // O equipamento escolhido na lista, com o nome como estava no dia.
    equipmentLabel: v.optional(v.string()),
    status: customerRequestStatus,
    serviceOrderId: v.optional(v.id("serviceOrders")),
    reply: v.optional(v.string()),
    handledByUserId: v.optional(v.id("users")),
    handledAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_status_and_createdAt", ["status", "createdAt"])
    .index("by_customerId_and_createdAt", ["customerId", "createdAt"])
    .index("by_linkId_and_createdAt", ["linkId", "createdAt"])
    .index("by_serviceOrderId", ["serviceOrderId"]),
};
