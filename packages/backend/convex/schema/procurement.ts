import { defineTable } from "convex/server";
import { v } from "convex/values";
import { externalRefFields } from "./externalRef";

// Catálogo de materiais, fornecedores, preços e takeoffs do app desktop.

export const materialStatus = v.union(
  v.literal("draft"),
  v.literal("active"),
  v.literal("archived")
);

export const replenishmentState = v.union(
  v.literal("unconfigured"),
  v.literal("healthy"),
  v.literal("reorder"),
  v.literal("below_minimum")
);

export const takeoffStatus = v.union(
  v.literal("draft"),
  v.literal("pricing"),
  v.literal("quoted"),
  v.literal("approved"),
  v.literal("archived")
);

export const takeoffItemStatus = v.union(
  v.literal("draft"),
  v.literal("needs_review"),
  v.literal("matched"),
  v.literal("sent_to_supplier"),
  v.literal("quoted"),
  v.literal("selected"),
  v.literal("purchased")
);

/** Origem de um takeoff criado fora do app web. */

export const takeoffSource = v.literal("desktop");

// Memória do agente de IA do RLP Takeoff. Mesmos valores de
// @rlpapp/shared/takeoff/agentMemory.
export const takeoffAgentMemoryKind = v.union(
  v.literal("nota"),
  v.literal("termo"),
  v.literal("simbolo")
);
export const takeoffAgentMemoryStatus = v.union(v.literal("ativa"), v.literal("proposta"));
export const takeoffAgentMemoryOrigin = v.union(v.literal("usuario"), v.literal("agente"));

// Kits (presets) do RLP Takeoff: um trecho desenhado (ou um clique) mede
// vários materiais de uma vez. Mesma forma de `Kit` em
// @rlpapp/shared/takeoff/kits, que o app desktop consome.
export const takeoffKitMode = v.union(v.literal("linear"), v.literal("count"));

export const takeoffKitComponentKind = v.union(
  v.literal("count"),
  v.literal("linear"),
  v.literal("area")
);
/** Linha da tabela de materiais por peso do RLP Takeoff. */

export const takeoffWeightRow = v.object({
  name: v.string(),
  group: v.string(),
  /** kg por metro ("m") ou por peça ("pç"). */
  unit: v.union(v.literal("m"), v.literal("pç")),
  /** Chave do insumo (BASE_MATERIALS em @rlpapp/shared/takeoff/weights). */
  material: v.string(),
  kgPerUnit: v.number(),
});

/** Linha de uma tabela de bitolas de VRF: a partir de `hp`, este par gás/líquido. */

export const takeoffVrfHpRow = v.object({
  hp: v.number(),
  gas: v.string(),
  liquid: v.string(),
});

/** Regras de uma marca de VRF (mesma forma de VrfBrand em @rlpapp/shared). */

export const takeoffVrfBrand = v.object({
  id: v.string(),
  name: v.string(),
  main: v.array(takeoffVrfHpRow),
  trunk: v.array(takeoffVrfHpRow),
  branch: v.array(takeoffVrfHpRow),
  ykit: v.array(v.object({ hp: v.number(), model: v.string() })),
});

/** Parâmetros de dutos de uma norma (DuctNormaDefaults em @rlpapp/shared/engenharia/ducts). */

export const takeoffDuctNorma = v.object({
  norma: v.union(v.literal(1), v.literal(2), v.literal(3)),
  /** Maior lado (cm) coberto por # 26, # 24, # 22 e # 20; acima, # 18. */
  gaugeLimits: v.array(v.number()),
  insulThickness: v.number(),
  flangeSpacing: v.number(),
  rechapThickness: v.number(),
  /** null = regra da planilha (20 %, 15 % acima de 10 000 kg). */
  sheetSlackPct: v.union(v.number(), v.null()),
  insulSlackPct: v.number(),
  supportsPct: v.number(),
});

export const takeoffAgentEffort = v.union(
  v.literal("low"),
  v.literal("medium"),
  v.literal("high")
);

export const takeoffAgentRunStatus = v.union(
  v.literal("running"),
  v.literal("completed"),
  v.literal("aborted"),
  v.literal("error")
);

/** Fases da passada do agente (`TakeoffPassPhaseId` em @rlpapp/shared/takeoff/agentPass). */
export const takeoffAgentPassPhase = v.union(
  v.literal("reading"),
  v.literal("planning"),
  v.literal("marking"),
  v.literal("checking")
);

/**
 * O que uma fase da passada define por conta própria (modelo, esforço e limite
 * de turnos das execuções dela); campo ausente = o valor da empresa. Mesma
 * forma de `TakeoffAgentPhaseOverride` em @rlpapp/shared/takeoff/agentPhaseSettings.
 */
export const takeoffAgentPhaseOverride = v.object({
  model: v.optional(v.string()),
  effort: v.optional(takeoffAgentEffort),
  maxTurnsPerRun: v.optional(v.number()),
});

export const takeoffAgentPhaseOverrides = v.object({
  reading: v.optional(takeoffAgentPhaseOverride),
  planning: v.optional(takeoffAgentPhaseOverride),
  marking: v.optional(takeoffAgentPhaseOverride),
  checking: v.optional(takeoffAgentPhaseOverride),
});

/**
 * Para que serve uma execução que não é uma mensagem do chat nem uma fase da
 * passada (`TakeoffAgentRunPurpose` em @rlpapp/shared/takeoff/agentRunPurpose).
 * `review_lessons`: lê o que a pessoa decidiu na revisão das sugestões e propõe
 * lições para a memória da empresa.
 */
export const takeoffAgentRunPurpose = v.union(v.literal("review_lessons"));

export const takeoffAgentPassStatus = v.union(
  /** O workflow espera o editor: o estado do takeoff ou o resultado de uma fase. */
  v.literal("running"),
  /** O plano foi apresentado e espera a aprovação de uma pessoa. */
  v.literal("awaiting_approval"),
  /** Uma fase usou as rodadas que tinha sem terminar. */
  v.literal("stuck"),
  /** Uma rodada foi interrompida, falhou ou não pôde começar. */
  v.literal("stopped"),
  v.literal("done"),
  v.literal("canceled"),
  /** O próprio workflow falhou (defeito, não uma recusa). */
  v.literal("error")
);

/**
 * Uma unidade da marcação (`TakeoffPassUnit` em @rlpapp/shared/takeoff/agentPass):
 * uma disciplina do orçamento, marcada numa conversa própria. O editor deriva
 * as unidades do takeoff; `id` é o mesmo enquanto a disciplina existir, e
 * `label` é o nome que o app mostra.
 */
export const takeoffAgentPassUnit = v.object({
  id: v.string(),
  label: v.string(),
});

/** O andamento de uma unidade como o editor relata (`TakeoffPassUnitProgress`). */
export const takeoffAgentPassUnitProgress = v.object({
  ...takeoffAgentPassUnit.fields,
  /** Linhas do inventário da unidade que pedem marcação. */
  entries: v.number(),
  /** Dessas, as que o takeoff já cobre. */
  covered: v.number(),
});

/** Rodadas de uma unidade da marcação nesta passada (`TakeoffPassUnitRuns`). */
export const takeoffAgentPassUnitRuns = v.object({
  ...takeoffAgentPassUnit.fields,
  attempts: v.number(),
});

/**
 * O que o editor deve fazer agora, decidido pelo workflow. `seq` cresce a
 * cada decisão: o editor sabe que a resposta ao que ele relatou chegou quando
 * vê um `seq` novo.
 */
export const takeoffAgentPassInstruction = v.object({
  seq: v.number(),
  kind: v.union(
    v.literal("run"),
    v.literal("approval"),
    v.literal("done"),
    v.literal("stuck"),
    v.literal("stopped")
  ),
  phase: v.optional(takeoffAgentPassPhase),
  /** Na marcação com unidade, a rodada é a da unidade. */
  attempt: v.optional(v.number()),
  missing: v.optional(v.array(v.string())),
  /** A unidade da marcação que a rodada marca, ou que usou as rodadas que tinha. */
  unit: v.optional(takeoffAgentPassUnit),
});

/**
 * O único evento que o workflow da passada aceita agora. Quem envia o evento
 * confere e troca este campo na mesma mutation, então um envio repetido ou
 * fora de hora nunca entra na fila do workflow.
 */
export const takeoffAgentPassExpectedEvent = v.union(
  /** O editor diz em que pé o takeoff está. */
  v.literal("takeoffState"),
  /** O editor diz como terminou a rodada de fase em andamento. */
  v.literal("phaseReport"),
  /** Uma pessoa responde ao plano: aprova, ou devolve pedindo ajustes. */
  v.literal("planApproval"),
  /**
   * The editor says the pages of the server reading are registered, or that it
   * will not send them (`takeoffAgentReading.ts`). Only a pass started with the
   * server reading begins by waiting for this.
   */
  v.literal("readingPages")
);

/**
 * The reading phase run on the server (`takeoffAgentPassPages`), as the pass
 * tells the editor: while the pages are uploaded, while they are read, and how
 * it ended. Absent on a pass that reads in the browser.
 */
export const takeoffAgentPassReading = v.object({
  status: v.union(
    /** The editor is uploading the pages. */
    v.literal("uploading"),
    /** The pages are being read, a few at a time. */
    v.literal("running"),
    /** It ended with at least one page read: the editor fetches the result. */
    v.literal("ready"),
    /** It ended with no page read (refused, or every page failed). */
    v.literal("failed"),
    /** The editor did not send the pages (over the bounds, an upload failed). */
    v.literal("skipped")
  ),
  /** Pages registered, read and given up on. */
  pages: v.number(),
  done: v.number(),
  failed: v.number(),
  /** Why it was not used or stopped early, in pt-BR, for the editor's status line. */
  message: v.optional(v.string()),
  /** The run (`takeoffAgentRuns`) the page calls are filed under. */
  runId: v.optional(v.id("takeoffAgentRuns")),
  endedAt: v.optional(v.number()),
});

const takeoffAgentPageRegion = v.object({
  x: v.number(),
  y: v.number(),
  w: v.number(),
  h: v.number(),
});

const takeoffAgentPageItem = v.object({
  source: v.string(),
  quantity: v.optional(v.number()),
  region: v.optional(takeoffAgentPageRegion),
});

/** One picture of a page in Convex Storage and the part of the page it shows, in page points. */
export const takeoffAgentPageTile = v.object({
  storageId: v.id("_storage"),
  region: takeoffAgentPageRegion,
  bytes: v.number(),
});

/**
 * What one model call read on one page (`ServerReadingExtraction` in
 * @rlpapp/shared/takeoff/agentServerReading).
 */
export const takeoffAgentPageExtraction = v.object({
  titleBlock: v.optional(
    v.object({
      sheetName: v.optional(v.string()),
      discipline: v.optional(v.string()),
      scale: v.optional(v.string()),
    })
  ),
  legend: v.array(v.object({ symbol: v.string(), meaning: v.string() })),
  scheduleRows: v.array(takeoffAgentPageItem),
  callouts: v.array(takeoffAgentPageItem),
  outOfScope: v.optional(v.string()),
});

export const takeoffAgentPassPageStatus = v.union(
  v.literal("pending"),
  v.literal("done"),
  v.literal("failed")
);

/**
 * O que o plano continha quando foi aprovado, como o editor informou
 * (`TakeoffPassPlanSnapshot` em @rlpapp/shared/takeoff/agentPass): o resumo
 * que a pessoa leu e quanto o plano cobria. Fica na passada para auditoria.
 */
export const takeoffAgentPassPlanSnapshot = v.object({
  summary: v.string(),
  locations: v.number(),
  disciplines: v.number(),
  /** Linhas do inventário (quadros e chamadas da prancha). */
  inventory: v.number(),
  /** Linhas com uma nota no lugar de uma linha de orçamento ou kit. */
  notes: v.number(),
});

export const takeoffAgentCallStatus = v.union(
  v.literal("ok"),
  v.literal("aborted"),
  v.literal("error")
);

export const takeoffAgentReviewStats = v.object({
  pending: v.number(),
  accepted: v.number(),
  edited: v.number(),
  rejected: v.number(),
  updatedAt: v.number(),
});

export const takeoffKitComponent = v.object({
  /** Nome no catálogo do app (produto da empresa ou material das planilhas). */
  name: v.string(),
  /**
   * Código do material no catálogo de compras (MAT-000123). Com ele o app liga
   * o item ao material (preço, cotação, propostas) qualquer que seja o nome;
   * ausente num item próprio que o catálogo não tem.
   */
  sku: v.optional(v.string()),
  /** Seção do orçamento (Tubulações, Equipamentos, ...). */
  group: v.string(),
  /** Disciplina (Infra AC, Detecção de Incêndio, ...). */
  system: v.optional(v.string()),
  kind: takeoffKitComponentKind,
  /** Multiplicador da medida (kit linear) ou quantidade por clique (kit de contagem). */
  factor: v.number(),
});

/** Resumo de uma aba da planilha orçamentária publicada pelo desktop. */

export const takeoffBudgetSheet = v.object({
  name: v.string(),
  bdi: v.number(),
  extrasPct: v.number(),
  materialCents: v.number(),
  laborCents: v.number(),
  extrasEachCents: v.number(),
  totalCents: v.number(),
  proposalCents: v.number(),
});

/** Cabeçalho do orçamento publicado pelo desktop (ver @rlpapp/shared). */

export const takeoffBudgetMeta = v.object({
  proposalNumber: v.optional(v.string()),
  estimator: v.optional(v.string()),
  client: v.optional(v.string()),
  site: v.optional(v.string()),
  system: v.optional(v.string()),
  currency: v.optional(v.string()),
  sheets: v.array(takeoffBudgetSheet),
});

export const priceEventSource = v.union(
  v.literal("manual"),
  v.literal("quote"),
  v.literal("purchase"),
  v.literal("invoice"),
  v.literal("whatsapp"),
  v.literal("supplier_form"),
  v.literal("excel_import")
);

/** Frete da proposta: CIF (por conta do fornecedor) ou FOB (por conta da RLP). */
export const quoteFreight = v.union(v.literal("cif"), v.literal("fob"));

export const priceEventReviewStatus = v.union(
  v.literal("unreviewed"),
  v.literal("reviewed"),
  v.literal("ignored"),
  v.literal("duplicate")
);

/** Status da ordem de compra (rótulos em @rlpapp/shared/compras/purchaseOrders). */
export const purchaseOrderStatus = v.union(
  v.literal("draft"),
  v.literal("awaiting_authorization"),
  v.literal("authorized"),
  v.literal("delivered"),
  v.literal("invoiced"),
  v.literal("cancelled")
);

/** Quem o fornecedor fatura: o cliente da obra direto ou a RLP. */
export const purchaseOrderBilling = v.union(v.literal("direct"), v.literal("rlp"));

/** Onde o material é entregue. */
export const purchaseOrderDeliveryLocation = v.union(
  v.literal("obra"),
  v.literal("rlp"),
  v.literal("oficina")
);

export const materialDimensions = v.object({
  widthMm: v.optional(v.number()),
  heightMm: v.optional(v.number()),
  lengthMm: v.optional(v.number()),
  thicknessMm: v.optional(v.number()),
  diameterMm: v.optional(v.number()),
});

export const procurementTables = {
  materialFamilies: defineTable({
    name: v.string(),
    nameNormalized: v.string(),
    category: v.optional(v.string()),
    baseUnit: v.optional(v.string()),
    // Variante usada como referência de preço da família no orçamento
    // (ex.: o split 9.000 BTU/h da LG quente e frio). Ausente = nenhuma.
    defaultMaterialId: v.optional(v.id("materials")),
    active: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_name_normalized", ["nameNormalized"])
    .index("by_active", ["active"]),
  materials: defineTable({
    name: v.string(),
    // Optional for legacy/incomplete rows that block schema push.
    // New materials must still set familyId in mutations.
    familyId: v.optional(v.id("materialFamilies")),
    variantLabel: v.optional(v.string()),
    dimensions: v.optional(materialDimensions),
    // Chave canônica da combinação família + atributos que definem o SKU.
    // Optional for the same legacy-row reason as familyId.
    identityKey: v.optional(v.string()),
    // SKU interno (ex.: MAT-000001). Gerado automaticamente, editável.
    sku: v.optional(v.string()),
    barcode: v.optional(v.string()),
    manufacturer: v.optional(v.string()),
    manufacturerPartNumber: v.optional(v.string()),
    category: v.optional(v.string()),
    unit: v.optional(v.string()),
    purchaseUnit: v.optional(v.string()),
    unitsPerPurchaseUnit: v.optional(v.number()),
    trackInventory: v.optional(v.boolean()),
    spec: v.optional(v.string()),
    brandPreference: v.optional(v.string()),
    // Pequeno conjunto de propriedades usado nas regras de compatibilidade.
    technicalAttributes: v.optional(
      v.array(
        v.object({
          key: v.string(),
          value: v.string(),
        })
      )
    ),
    // Texto denormalizado para busca (nome, sku, fabricante, etc.).
    searchText: v.optional(v.string()),
    imageId: v.optional(v.id("_storage")),
    // Mão de obra por unidade (`unit`) usada nos orçamentos do RLP Takeoff,
    // em centavos. Ausente = sem preço de mão de obra cadastrado.
    laborPriceCents: v.optional(v.number()),
    // Quando o preço de mão de obra foi definido pela última vez.
    laborPriceUpdatedAt: v.optional(v.number()),
    active: v.boolean(),
    status: v.optional(materialStatus),
    // Set when this material was merged into another (status "archived");
    // lets external consumers (RLP Takeoff) follow the redirect.
    mergedIntoId: v.optional(v.id("materials")),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
  })
    .index("by_name", ["name"])
    .index("by_active", ["active"])
    .index("by_status", ["status"])
    .index("by_category", ["category"])
    .index("by_sku", ["sku"])
    .index("by_barcode", ["barcode"])
    .index("by_searchText", ["searchText"])
    .index("by_family", ["familyId"])
    .index("by_identity_key", ["identityKey"])
    .searchIndex("search_text", {
      searchField: "searchText",
      filterFields: ["active"],
    }),
  materialSkuCounters: defineTable({
    key: v.literal("material"),
    nextNumber: v.number(),
  }).index("by_key", ["key"]),
  materialImportRows: defineTable({
    source: v.string(),
    rowKey: v.string(),
    materialId: v.id("materials"),
    sourceMaterialId: v.optional(v.string()),
    sourceDetailId: v.optional(v.string()),
    sourceRowNumber: v.optional(v.number()),
    quantity: v.optional(v.number()),
    unitCostCents: v.optional(v.number()),
    importedAt: v.number(),
  })
    .index("by_source_row", ["source", "rowKey"])
    .index("by_material", ["materialId"]),
  suppliers: defineTable({
    // Nome fantasia (ou nome da pessoa física).
    name: v.string(),
    personType: v.optional(v.union(v.literal("pf"), v.literal("pj"))),
    // Razão social (PJ).
    legalName: v.optional(v.string()),
    // CNPJ/CPF como informado; `taxIdNormalized` guarda só dígitos.
    taxId: v.optional(v.string()),
    taxIdNormalized: v.optional(v.string()),
    stateRegistration: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    website: v.optional(v.string()),
    address: v.optional(v.string()),
    // Condições comerciais padrão (ex.: "28 DDL", "à vista").
    paymentTerms: v.optional(v.string()),
    // Prazo de entrega padrão em dias (pode ser sobrescrito por material).
    defaultLeadTimeDays: v.optional(v.number()),
    categories: v.optional(v.array(v.string())),
    notes: v.optional(v.string()),
    active: v.boolean(),
    ...externalRefFields,
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
  })
    .index("by_name", ["name"])
    .index("by_tax_id_normalized", ["taxIdNormalized"])
    .index("by_active", ["active"])
    .index("by_externalSource_and_externalId", ["externalSource", "externalId"]),
  supplierContacts: defineTable({
    supplierId: v.id("suppliers"),
    name: v.string(),
    email: v.optional(v.string()),
    whatsapp: v.optional(v.string()),
    role: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_supplier", ["supplierId"]),
  supplierMaterials: defineTable({
    supplierId: v.id("suppliers"),
    materialId: v.id("materials"),
    supplierCode: v.optional(v.string()),
    supplierDescription: v.optional(v.string()),
    purchaseUnit: v.optional(v.string()),
    unitsPerPurchaseUnit: v.optional(v.number()),
    leadTimeDays: v.optional(v.number()),
    preferred: v.boolean(),
    active: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_supplier", ["supplierId"])
    .index("by_material", ["materialId"])
    .index("by_supplier_material", ["supplierId", "materialId"])
    .index("by_supplier_code", ["supplierId", "supplierCode"]),
  // Padrões da empresa dos kits do RLP Takeoff, editados em App Takeoff →
  // Kits no dashboard e publicados com o catálogo (`takeoffCatalog`). `key` é
  // o id que o app usa (os trechos salvos num projeto o guardam); os kits de
  // fábrica do app têm chaves fixas (kit-9-000-inverter) para que a cópia
  // local de cada usuário continue pareada com a da empresa. Remover
  // desativa, nunca apaga: a chave fica reservada.
  takeoffKits: defineTable({
    key: v.string(),
    name: v.string(),
    mode: takeoffKitMode,
    /** Prefixo do rótulo no desenho ('1/4" · 3/8"'); ausente = sem rótulo. */
    label: v.optional(v.string()),
    /**
     * Quando usar o kit, escrito pela empresa para quem escolhe (pessoa ou o
     * agente de IA do app): equipamentos, capacidades e bitolas a que serve e
     * onde não serve. Ausente = sem descrição.
     */
    usage: v.optional(v.string()),
    components: v.array(takeoffKitComponent),
    sortOrder: v.number(),
    active: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedByUserId: v.optional(v.id("users")),
  })
    .index("by_key", ["key"])
    .index("by_active_sortOrder", ["active", "sortOrder"]),
  // Demais configurações do RLP Takeoff editadas em App Takeoff no dashboard e
  // publicadas com o catálogo: um documento por `kind`. Mesmas formas de
  // @rlpapp/shared/takeoff/weights e vrfBrands. O app aplica tudo como padrão
  // sob as alterações locais de cada usuário.
  takeoffSettings: defineTable(
    v.union(
      // Materiais por peso (kg por unidade × preço do insumo) e kg/m² por
      // bitola de chapa dos dutos.
      v.object({
        kind: v.literal("weights"),
        rows: v.array(takeoffWeightRow),
        gaugeWeights: v.record(v.string(), v.number()),
        updatedAt: v.number(),
        updatedByUserId: v.optional(v.id("users")),
      }),
      // Preço por kg dos insumos (cobre, cobre_grosso, chapa).
      v.object({
        kind: v.literal("basePrices"),
        prices: v.record(v.string(), v.number()),
        updatedAt: v.number(),
        updatedByUserId: v.optional(v.id("users")),
      }),
      // Regras das marcas de VRF: tabelas de bitola por HP e modelos de Y-kit.
      v.object({
        kind: v.literal("vrfBrands"),
        brands: v.array(takeoffVrfBrand),
        updatedAt: v.number(),
        updatedByUserId: v.optional(v.id("users")),
      }),
      // Mão de obra global: R$/kg de chapa (dutos) e R$ por evaporadora (VRF).
      // Um takeoff pode fixar o próprio valor; ausente aqui = padrão da planilha.
      v.object({
        kind: v.literal("labor"),
        ductPerKg: v.optional(v.number()),
        vrfPerEvap: v.optional(v.number()),
        updatedAt: v.number(),
        updatedByUserId: v.optional(v.id("users")),
      }),
      // Parâmetros de dutos por norma (bitola pelo lado maior, espessuras e
      // folgas): o takeoff parte deles ao escolher a norma e pode ajustar.
      v.object({
        kind: v.literal("ductNormas"),
        normas: v.array(takeoffDuctNorma),
        updatedAt: v.number(),
        updatedByUserId: v.optional(v.id("users")),
      }),
      // Agente de IA integrado do RLP Takeoff: modelo, esforço, chave liga/desliga,
      // orçamentos mensais (empresa e por usuário), limites por execução, versão
      // do prompt e ajustes por fase da passada. Editado em App Takeoff → IA no
      // dashboard.
      v.object({
        kind: v.literal("agent"),
        enabled: v.boolean(),
        model: v.string(),
        effort: takeoffAgentEffort,
        monthlyCompanyBudgetUsdCents: v.number(),
        monthlyUserBudgetUsdCents: v.number(),
        maxTurnsPerRun: v.number(),
        maxTokensPerTurn: v.number(),
        promptVersion: v.string(),
        instructionsExtra: v.optional(v.string()),
        /** Ajustes por fase da passada; ausente = todas usam os valores acima. */
        phaseOverrides: v.optional(takeoffAgentPhaseOverrides),
        /**
         * Rodar as lições da revisão sozinho quando a pessoa termina de revisar
         * as sugestões; ausente = desligado (o editor só oferece).
         */
        autoReviewLessons: v.optional(v.boolean()),
        /**
         * The reading phase runs on the server, every page in parallel
         * (`takeoffAgentReading.ts`); absent or false = in the browser.
         */
        serverReading: v.optional(v.boolean()),
        updatedAt: v.number(),
        updatedByUserId: v.optional(v.id("users")),
      })
    )
  ).index("by_kind", ["kind"]),
  // Histórico dos preços por kg publicados em `takeoffSettings` (basePrices):
  // um ponto por insumo cada vez que o preço dele muda. `price` nulo = o preço
  // foi apagado e o app voltou ao padrão do fornecedor. Alimenta os gráficos
  // de variação em App Takeoff → Gerais.
  takeoffPriceHistory: defineTable({
    material: v.string(),
    price: v.union(v.number(), v.null()),
    /** Data em que o preço passou a valer (registros manuais: meia-noite de Brasília). */
    recordedAt: v.number(),
    recordedByUserId: v.optional(v.id("users")),
    /** Fonte ou observação do registro (cotação, fornecedor...). */
    note: v.optional(v.string()),
  }).index("by_material_recordedAt", ["material", "recordedAt"]),
  // Memória do agente de IA do RLP Takeoff: as convenções da empresa sobre as
  // plantas que recebe, lidas pelo agente a cada levantamento e compartilhadas
  // por todos os usuários do app. Tabela pequena por construção (o limite está
  // em @rlpapp/shared/takeoff/agentMemory): é lida inteira, sem índices.
  takeoffAgentMemory: defineTable({
    kind: takeoffAgentMemoryKind,
    /** Cliente ou projetista a que se aplica; vazio = todos os levantamentos. */
    scope: v.string(),
    /** Anotação: a regra. Termo: o texto como aparece na planta. Símbolo: o que ele mostra. */
    text: v.string(),
    /** Termo e símbolo: o item que representam (material, kit ou nome de item). */
    target: v.optional(v.string()),
    /** Símbolo: recorte da planta em PNG, base64. */
    image: v.optional(v.string()),
    /** "proposta" foi sugerida por um agente e espera uma pessoa aprovar. */
    status: takeoffAgentMemoryStatus,
    origin: takeoffAgentMemoryOrigin,
    /** Nome do takeoff em que foi aprendida (informativo). */
    source: v.optional(v.string()),
    /** Anotações e termos: chave da mesma lição, para não duplicar. */
    dedupeKey: v.optional(v.string()),
    createdAt: v.number(),
    createdByUserId: v.id("users"),
    approvedAt: v.optional(v.number()),
    approvedByUserId: v.optional(v.id("users")),
  }),
  // Execuções do agente de IA integrado do RLP Takeoff (um registro por envio
  // do usuário no painel de chat). Guarda totais de tokens/custo em micro-USD e
  // o retorno da revisão humana (`reviewStats`) para medir custo × acerto.
  takeoffAgentRuns: defineTable({
    userId: v.id("users"),
    /** Mês em Brasília ("AAAA-MM") para totalizar os orçamentos mensais. */
    month: v.string(),
    takeoffExternalId: v.optional(v.string()),
    takeoffName: v.optional(v.string()),
    model: v.string(),
    effort: takeoffAgentEffort,
    promptVersion: v.string(),
    status: takeoffAgentRunStatus,
    turns: v.number(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    cacheReadTokens: v.number(),
    cacheCreationTokens: v.number(),
    /** Custo acumulado em micro-USD (1 USD = 1_000_000). */
    costMicroUsd: v.number(),
    /** Chamadas em andamento nesta execução (trava de concorrência do proxy). */
    inFlightCalls: v.number(),
    reviewStats: v.optional(takeoffAgentReviewStats),
    errorMessage: v.optional(v.string()),
    /** Passada (`takeoffAgentPasses`) e fase a que esta execução pertence, quando há. */
    passId: v.optional(v.id("takeoffAgentPasses")),
    passPhase: v.optional(takeoffAgentPassPhase),
    /** Para que a execução serviu, quando não é chat nem fase da passada. */
    purpose: v.optional(takeoffAgentRunPurpose),
    /** Na marcação, o nome da unidade (a disciplina) que esta execução marca. */
    passUnit: v.optional(v.string()),
    startedAt: v.number(),
    updatedAt: v.number(),
    endedAt: v.optional(v.number()),
  })
    .index("by_month_startedAt", ["month", "startedAt"])
    .index("by_user_month", ["userId", "month"])
    .index("by_takeoff_external", ["takeoffExternalId", "startedAt"])
    .index("by_passId_and_startedAt", ["passId", "startedAt"]),
  // Passadas do agente de IA conduzidas pelo workflow (takeoffAgentPass.ts): o
  // backend decide a próxima fase e espera o editor, que é quem enxerga a
  // planta e o takeoff. Cada rodada de fase é uma `takeoffAgentRuns`.
  takeoffAgentPasses: defineTable({
    userId: v.id("users"),
    takeoffExternalId: v.optional(v.string()),
    takeoffName: v.optional(v.string()),
    workspaceId: v.optional(v.id("takeoffWorkspaces")),
    /** Id do workflow no componente (ausente só entre criar a linha e iniciá-lo). */
    workflowId: v.optional(v.string()),
    status: takeoffAgentPassStatus,
    /** Fase da última decisão. */
    phase: v.optional(takeoffAgentPassPhase),
    /** Rodadas de cada fase nesta passada; as da marcação somam as das unidades dela. */
    attempts: v.object({
      reading: v.optional(v.number()),
      planning: v.optional(v.number()),
      marking: v.optional(v.number()),
      checking: v.optional(v.number()),
    }),
    /**
     * Rodadas de cada unidade da marcação: é por unidade que a marcação conta
     * as tentativas. Ausente numa passada anterior às unidades (ou de um editor
     * anterior a elas), que conta a marcação por fase. No máximo uma linha por
     * rodada da passada, que tem teto (`takeoffPassMaxRuns`).
     */
    unitAttempts: v.optional(v.array(takeoffAgentPassUnitRuns)),
    /** As unidades da marcação e o andamento de cada uma, como o editor relatou por último. */
    markingUnits: v.optional(v.array(takeoffAgentPassUnitProgress)),
    /** Rodadas de fase ao todo. */
    runs: v.number(),
    instruction: v.optional(takeoffAgentPassInstruction),
    /** Ausente enquanto o workflow decide, e depois que a passada termina. */
    expectedEvent: v.optional(takeoffAgentPassExpectedEvent),
    approvedAt: v.optional(v.number()),
    approvedByUserId: v.optional(v.id("users")),
    /** O plano que foi aprovado, como o editor informou ao aprovar. */
    approvedPlan: v.optional(takeoffAgentPassPlanSnapshot),
    /** Vezes que o usuário devolveu o plano pedindo ajustes, em vez de aprovar. */
    planRevisions: v.optional(v.number()),
    /** O último pedido de ajustes, nas palavras do usuário, e quando foi feito. */
    planRevisionFeedback: v.optional(v.string()),
    planRevisionAt: v.optional(v.number()),
    /** The reading phase run on the server, when this pass asked for it. */
    reading: v.optional(takeoffAgentPassReading),
    errorMessage: v.optional(v.string()),
    startedAt: v.number(),
    updatedAt: v.number(),
    endedAt: v.optional(v.number()),
  })
    .index("by_takeoffExternalId_and_userId_and_startedAt", [
      "takeoffExternalId",
      "userId",
      "startedAt",
    ])
    .index("by_userId_and_startedAt", ["userId", "startedAt"]),
  // Pages of a pass whose reading phase runs on the server
  // (takeoffAgentReading.ts): the editor uploads readable pictures of each page
  // to Convex Storage and registers them here; one model call per page reads
  // them and leaves what it found (`extraction`). The pictures are client
  // drawings: they belong to the pass, only its owner registers or reads them,
  // and they are deleted as soon as the reading ends, again when the pass ends
  // in any way, and by a sweep (`stored` is what the sweep looks for).
  takeoffAgentPassPages: defineTable({
    passId: v.id("takeoffAgentPasses"),
    userId: v.id("users"),
    /** Order of the page in the pass: the drawings in the takeoff's order, then their pages. */
    index: v.number(),
    /** The drawing's id in the takeoff, and its name for the notes. */
    drawingKey: v.string(),
    drawingName: v.string(),
    /** 0-based page of the drawing's PDF. */
    page: v.number(),
    /** Page size in page points. */
    width: v.number(),
    height: v.number(),
    tiles: v.array(takeoffAgentPageTile),
    /** The page's selectable text with positions, clipped; emptied with the pictures. */
    text: v.string(),
    status: takeoffAgentPassPageStatus,
    /** Model calls made for this page. */
    attempts: v.number(),
    extraction: v.optional(takeoffAgentPageExtraction),
    error: v.optional(v.string()),
    /** True while the pictures are still in storage. */
    stored: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_passId_and_index", ["passId", "index"])
    .index("by_stored_and_createdAt", ["stored", "createdAt"]),
  // Chamadas individuais ao modelo dentro de uma execução (`takeoffAgentRuns`),
  // gravadas pelo proxy HTTP ao fim de cada stream (inclusive aborto ou erro).
  takeoffAgentCalls: defineTable({
    runId: v.id("takeoffAgentRuns"),
    userId: v.id("users"),
    month: v.string(),
    turn: v.number(),
    model: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    cacheReadTokens: v.number(),
    cacheCreationTokens: v.number(),
    costMicroUsd: v.number(),
    requestBytes: v.number(),
    imageCount: v.number(),
    toolsCalled: v.array(v.string()),
    durationMs: v.number(),
    status: takeoffAgentCallStatus,
    stopReason: v.optional(v.string()),
    errorMessage: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_run", ["runId", "turn"])
    .index("by_month", ["month", "createdAt"])
    .index("by_user_month", ["userId", "month"]),
  // Totais mensais agregados por usuário (1 linha por mês × usuário) para
  // aplicar orçamentos e montar o painel sem truncar em limites de leitura.
  takeoffAgentMonthlyUsage: defineTable({
    month: v.string(),
    userId: v.id("users"),
    runs: v.number(),
    turns: v.number(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    cacheReadTokens: v.number(),
    cacheCreationTokens: v.number(),
    costMicroUsd: v.number(),
    inFlightCalls: v.number(),
    acceptedCount: v.number(),
    editedCount: v.number(),
    rejectedCount: v.number(),
    updatedAt: v.number(),
  })
    .index("by_month", ["month"])
    .index("by_month_user", ["month", "userId"]),
  takeoffs: defineTable({
    projectId: v.optional(v.id("projects")),
    name: v.string(),
    status: v.optional(takeoffStatus),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
    createdByUserId: v.optional(v.id("users")),
    // Orçamentos publicados pelo app desktop de takeoff: `externalId` é o id
    // do projeto no desktop (único por origem); republicar atualiza o mesmo
    // takeoff.
    source: v.optional(takeoffSource),
    externalId: v.optional(v.string()),
    budget: v.optional(takeoffBudgetMeta),
    publishedAt: v.optional(v.number()),
    publishedByUserId: v.optional(v.id("users")),
  })
    .index("by_project", ["projectId"])
    .index("by_status", ["status"])
    .index("by_created", ["createdAt"])
    .index("by_source_external", ["source", "externalId"]),
  takeoffItems: defineTable({
    takeoffId: v.id("takeoffs"),
    projectId: v.optional(v.id("projects")),
    rawDescription: v.string(),
    quantity: v.optional(v.number()),
    unit: v.optional(v.string()),
    materialId: v.optional(v.id("materials")),
    customDimensions: v.optional(materialDimensions),
    customSpecification: v.optional(v.string()),
    estimatedUnitPriceCents: v.optional(v.number()),
    notes: v.optional(v.string()),
    status: v.optional(takeoffItemStatus),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
    // Linhas vindas do desktop: id estável (item + aba + seção), aba
    // (disciplina / sistema), seção (local ou grupo), preço de mão de obra e
    // posição na planilha.
    externalLineId: v.optional(v.string()),
    sheet: v.optional(v.string()),
    section: v.optional(v.string()),
    laborUnitPriceCents: v.optional(v.number()),
    sortOrder: v.optional(v.number()),
    // Totais da linha (material / mão de obra) como o desktop calculou, com o
    // preço sem arredondar; valem enquanto quantidade e preço não mudam aqui
    // (updateItem / applySuggestedPrice os apagam).
    materialTotalCents: v.optional(v.number()),
    laborTotalCents: v.optional(v.number()),
    // Linha que saiu do orçamento desktop mas foi mantida porque a Compras
    // já trabalhou nela (cotação ou status avançado).
    externalRemovedAt: v.optional(v.number()),
  })
    .index("by_takeoff", ["takeoffId"])
    .index("by_takeoff_external_line", ["takeoffId", "externalLineId"])
    .index("by_project", ["projectId"])
    .index("by_material", ["materialId"])
    .index("by_status", ["status"]),
  priceEvents: defineTable({
    rawDescription: v.optional(v.string()),
    materialId: v.optional(v.id("materials")),
    supplierId: v.optional(v.id("suppliers")),
    supplierNameRaw: v.optional(v.string()),
    unitPriceCents: v.number(),
    unit: v.optional(v.string()),
    quantity: v.optional(v.number()),
    source: priceEventSource,
    occurredAt: v.number(),
    validUntil: v.optional(v.number()),
    projectId: v.optional(v.id("projects")),
    takeoffId: v.optional(v.id("takeoffs")),
    // Item do takeoff que originou a cotação (fabricados sob medida).
    takeoffItemId: v.optional(v.id("takeoffItems")),
    // Medidas do item cotado: fabricados sob medida só são comparáveis por
    // tamanho, então cada cotação guarda as suas para alimentar estimativas.
    dimensions: v.optional(materialDimensions),
    notes: v.optional(v.string()),
    // Proposta do fornecedor de onde veio o preço (várias linhas, mesma data).
    quoteProposalId: v.optional(v.id("quoteProposals")),
    reviewStatus: v.optional(priceEventReviewStatus),
    needsReview: v.boolean(),
    createdAt: v.number(),
    createdByUserId: v.optional(v.id("users")),
  })
    .index("by_material", ["materialId"])
    // Por data do preço (não de criação): janelas como "últimos 6 meses" e o
    // lançamento retroativo, em que um preço antigo é criado hoje.
    .index("by_material_and_occurred_at", ["materialId", "occurredAt"])
    .index("by_supplier_and_occurred_at", ["supplierId", "occurredAt"])
    .index("by_quote_proposal", ["quoteProposalId"])
    .index("by_supplier", ["supplierId"])
    .index("by_material_supplier", ["materialId", "supplierId"])
    .index("by_project", ["projectId"])
    .index("by_takeoff", ["takeoffId"])
    .index("by_takeoff_item", ["takeoffItemId"])
    .index("by_occurred_at", ["occurredAt"])
    .index("by_needs_review", ["needsReview"])
    .index("by_review_status", ["reviewStatus"]),
  // Proposta de um fornecedor: os preços que ele passou de uma vez (cada linha é
  // um priceEvent com `quoteProposalId`). Propostas da mesma semana formam a
  // rodada que o mapa de cotação compara; `weekStart` (segunda 00:00 em
  // Brasília) é derivado de `receivedAt` e indexado para isso.
  quoteProposals: defineTable({
    supplierId: v.optional(v.id("suppliers")),
    supplierNameRaw: v.optional(v.string()),
    receivedAt: v.number(),
    weekStart: v.number(),
    validUntil: v.optional(v.number()),
    // Condição de pagamento como o fornecedor escreveu ("28 dias", "30/60").
    paymentTerms: v.optional(v.string()),
    freight: v.optional(quoteFreight),
    // Número ou identificação da proposta no fornecedor.
    reference: v.optional(v.string()),
    projectId: v.optional(v.id("projects")),
    takeoffId: v.optional(v.id("takeoffs")),
    notes: v.optional(v.string()),
    ...externalRefFields,
    createdAt: v.number(),
    createdByUserId: v.optional(v.id("users")),
    updatedAt: v.optional(v.number()),
  })
    .index("by_week_start", ["weekStart"])
    // Os filtros da lista terminam em `receivedAt`: "as mais recentes" é pela
    // data da proposta, não pela ordem em que foram lançadas.
    .index("by_receivedAt", ["receivedAt"])
    .index("by_supplierId_and_receivedAt", ["supplierId", "receivedAt"])
    .index("by_projectId_and_receivedAt", ["projectId", "receivedAt"])
    .index("by_projectId_and_supplierId_and_receivedAt", [
      "projectId",
      "supplierId",
      "receivedAt",
    ])
    .index("by_externalSource_and_externalId", ["externalSource", "externalId"]),
  // Ordem de compra (OC) emitida para uma obra. O número ("26.37838CO") se
  // repete entre obras (a OC que atende duas obras tem um PDF em cada uma), então
  // a OC é única pelo par número + obra: é a chave de `purchaseOrders:upsert`.
  // A referência externa ("CO" + número) é informativa aqui e não é única.
  purchaseOrders: defineTable({
    number: v.string(),
    // A sequência do número (37838 em 26.37838CO), que continua de um ano
    // para o outro: o próximo número sai da maior, não do último ano.
    sequence: v.optional(v.number()),
    projectId: v.id("projects"),
    supplierId: v.optional(v.id("suppliers")),
    // Fornecedor como está no documento, quando ainda não está no cadastro.
    supplierNameRaw: v.optional(v.string()),
    // Chave de @rlpapp/shared/compras/disciplines; nas OCs da planilha pode
    // ser um texto fora da lista.
    discipline: v.optional(v.string()),
    description: v.optional(v.string()),
    amountCents: v.number(),
    billing: v.optional(purchaseOrderBilling),
    // Faturamento direto: o cliente faturado (padrão: o cliente da obra).
    billedToCustomerId: v.optional(v.id("customers")),
    deliveryLocation: v.optional(purchaseOrderDeliveryLocation),
    issuedAt: v.number(),
    authorizedAt: v.optional(v.number()),
    // Quem autorizou, como registrado (nome); `authorizedByUserId` quando foi no app.
    authorizedBy: v.optional(v.string()),
    authorizedByUserId: v.optional(v.id("users")),
    expectedDeliveryAt: v.optional(v.number()),
    deliveredAt: v.optional(v.number()),
    // Quem recebeu o material, como registrado (nome).
    receivedBy: v.optional(v.string()),
    // Número da nota fiscal do fornecedor.
    invoiceNumber: v.optional(v.string()),
    status: purchaseOrderStatus,
    // PDF da OC: arquivo no storage do Convex ou link do SharePoint.
    pdfFileId: v.optional(v.id("_storage")),
    pdfSharePointUrl: v.optional(v.string()),
    // OC reemitida: a que esta substitui (a anterior fica cancelada).
    supersedesId: v.optional(v.id("purchaseOrders")),
    notes: v.optional(v.string()),
    ...externalRefFields,
    createdAt: v.number(),
    createdByUserId: v.optional(v.id("users")),
    updatedAt: v.optional(v.number()),
    updatedByUserId: v.optional(v.id("users")),
  })
    .index("by_number", ["number"])
    .index("by_number_and_projectId", ["number", "projectId"])
    .index("by_sequence", ["sequence"])
    .index("by_pdfFileId", ["pdfFileId"])
    .index("by_projectId_and_issuedAt", ["projectId", "issuedAt"])
    .index("by_status_and_issuedAt", ["status", "issuedAt"])
    .index("by_supplierId_and_issuedAt", ["supplierId", "issuedAt"])
    .index("by_issuedAt", ["issuedAt"])
    .index("by_expectedDeliveryAt", ["expectedDeliveryAt"])
    .index("by_status_and_expectedDeliveryAt", ["status", "expectedDeliveryAt"])
    .index("by_supersedesId", ["supersedesId"])
    .index("by_externalSource_and_externalId", ["externalSource", "externalId"]),
  // O que cada OC compra da lista de compras da obra. A OC lançada sem a lista
  // não tem linhas. `itemKey` identifica o item da lista (`shoppingItemKey`).
  purchaseOrderLines: defineTable({
    purchaseOrderId: v.id("purchaseOrders"),
    itemKey: v.string(),
    sheet: v.string(),
    description: v.string(),
    unit: v.optional(v.string()),
    materialId: v.optional(v.id("materials")),
    quantity: v.number(),
  }).index("by_purchaseOrderId", ["purchaseOrderId"]),
  // Proposals sent by the RLP Takeoff desktop app (`takeoffMaterials.proposeAsUser`).
  // One row per clientId so the app can retry the call safely.
  takeoffMaterialProposals: defineTable({
    clientId: v.string(),
    materialId: v.id("materials"),
    priceEventId: v.optional(v.id("priceEvents")),
    outcome: v.union(v.literal("created"), v.literal("matched")),
    requestedName: v.optional(v.string()),
    requestedUnit: v.optional(v.string()),
    requestedBy: v.optional(v.string()),
    /** Usuário logado no takeoff que enviou a proposta (ausente nas do antigo caminho por token). */
    requestedByUserId: v.optional(v.id("users")),
    takeoffName: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_client_id", ["clientId"])
    .index("by_material", ["materialId"]),
  materialAliases: defineTable({
    alias: v.string(),
    aliasNormalized: v.string(),
    materialId: v.id("materials"),
    createdAt: v.number(),
  })
    .index("by_alias_normalized", ["aliasNormalized"])
    .index("by_material", ["materialId"])
    .searchIndex("search_alias", { searchField: "aliasNormalized" }),

  // Workspaces do RLP Takeoff na web: cada projeto salvo na nuvem guarda os
  // metadados na tabela e o JSON completo do levantamento no Convex Storage
  // (`projectStorageId`) para não esbarrar no limite de 1 MiB por documento.
  takeoffWorkspaces: defineTable({
    name: v.string(),
    client: v.string(),
    site: v.string(),
    proposalNumber: v.string(),
    estimator: v.string(),
    system: v.string(),
    /** Mesmo `Project.id` usado no arquivo .takeoff.json e em `takeoffs.externalId`. */
    externalId: v.string(),
    projectStorageId: v.optional(v.id("_storage")),
    drawingCount: v.number(),
    itemCount: v.number(),
    revision: v.number(),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    createdByUserId: v.id("users"),
    updatedAt: v.number(),
    updatedByUserId: v.id("users"),
  })
    .index("by_updated_at", ["updatedAt"])
    .index("by_external_id", ["externalId"])
    .index("by_archived_updated", ["archivedAt", "updatedAt"])
    .index("by_project_storage", ["projectStorageId"]),
  // Plantas PDF anexadas a um workspace do RLP Takeoff na web (`cloud://<storageId>`).
  takeoffWorkspaceFiles: defineTable({
    workspaceId: v.id("takeoffWorkspaces"),
    storageId: v.id("_storage"),
    fileName: v.string(),
    sizeBytes: v.number(),
    contentType: v.string(),
    uploadedByUserId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_workspace", ["workspaceId"])
    .index("by_storage_id", ["storageId"])
    .index("by_workspace_storage", ["workspaceId", "storageId"]),
};
