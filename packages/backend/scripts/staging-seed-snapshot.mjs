// O que o seed de staging leva de um snapshot de produção (scripts/staging-seed.mjs).
//
// Lista de permissão: só as tabelas de COPIED_TABLES entram no staging. Tudo o mais fica de fora,
// inclusive tabelas antigas que ainda existem em produção e não estão mais no schema. Uma tabela
// nova do schema precisa entrar em uma das duas listas (tests/stagingSeed.test.ts falha sem isso),
// para que levar dado novo ao staging seja sempre uma decisão.

/** Dados de trabalho da empresa: cadastros, obras, materiais, estoque, contratos, takeoff. */
export const COPIED_TABLES = [
  // identidade: o cadastro de usuários é referência de quase todas as outras tabelas. O clerkId
  // de produção não vale na instância de desenvolvimento do Clerk; quem entra com o mesmo email é
  // vinculado ao cadastro no primeiro login (ensureUser).
  "users",
  // orçamentos
  "budgetCards",
  // contratos
  "customers",
  "customerContacts",
  "contractors",
  "contractorContacts",
  "contracts",
  "contractServiceItems",
  "medicoes",
  // engenharia
  "qrCodes",
  "qrBatches",
  "projects",
  "projectDocuments",
  "towers",
  "floors",
  "environments",
  "systems",
  "projectUnits",
  "projectEquipment",
  "checklistTemplates",
  "checklistItems",
  "equipmentHistory",
  "equipment",
  "maintenanceLogs",
  "projectDisciplines",
  "serviceStages",
  // ordens de serviço e PMOC
  "serviceOrderForms",
  "serviceOrders",
  "repairQuotes",
  "visitPlaces",
  "serviceOrderEquipmentChecks",
  "serviceOrderMessages",
  "maintenanceSites",
  "maintenancePlans",
  "maintenanceRoutines",
  "maintenancePlanEquipment",
  // estoque
  "inventoryLocations",
  "inventoryDocuments",
  "inventoryDocumentItems",
  "inventoryEvents",
  "inventoryBalances",
  "inventoryStockPolicies",
  "inventoryCompatibilityRules",
  "inventoryRequests",
  "inventoryRequestItems",
  "materialCaptures",
  // compras e takeoff
  "materialFamilies",
  "materials",
  "materialSkuCounters",
  "materialImportRows",
  "suppliers",
  "supplierContacts",
  "supplierMaterials",
  "takeoffKits",
  "takeoffSettings",
  "takeoffPriceHistory",
  "takeoffAgentMemory",
  "takeoffAgentRuns",
  "takeoffAgentPasses",
  "takeoffAgentCalls",
  "takeoffAgentMonthlyUsage",
  "takeoffs",
  "takeoffItems",
  "priceEvents",
  "quoteProposals",
  "purchaseOrders",
  "purchaseOrderLines",
  "clientProposals",
  "takeoffMaterialProposals",
  "materialAliases",
  "takeoffWorkspaces",
  "takeoffWorkspaceFiles",
  // WhatsApp / Atendimentos: vínculo conversa Chatwoot ↔ cliente/obra
  "whatsappConversationLinks",
];

/** Tabelas do schema que não vão para o staging, e por quê. */
export const SKIPPED_TABLES = {
  // caixa: saldo do banco e contas da empresa
  cashSettings: "caixa da empresa",
  cashBalances: "caixa da empresa",
  cashEntries: "caixa da empresa",
  cashPaymentPlans: "caixa da empresa",
  projectBudgets: "custo e lucro das obras: só a diretoria vê",
  projectDisciplineBudgets: "custo e lucro das obras: só a diretoria vê",
  projectExpenses: "custo e lucro das obras: só a diretoria vê",
  // credenciais: valeriam contra a API do staging
  agentTokens: "credencial",
  takeoffAuthCodes: "credencial",
  agentTokenCalls: "registro de uso de credencial",
  // o link abre sem login: copiado, valeria também no staging
  customerLinks: "credencial",
  customerRequests: "pedido de cliente com o telefone de quem escreveu",
  // aparelhos: com os tokens de push, os lembretes do staging chegariam no celular das pessoas
  pushTokens: "aparelho de uma pessoa",
  pushTickets: "aparelho de uma pessoa",
  notifications: "avisos pessoais",
  whatsappCases: "pedido de cliente com o telefone de quem escreveu",
  whatsappCaseEvents: "histórico dos atendimentos, que não são copiados",
  whatsappReplyDrafts: "resposta pronta para um cliente de verdade",
  whatsappDirectContacts: "contatos pessoais",
  notificationPreferences: "avisos pessoais",
  // auditoria: guarda o antes e o depois de qualquer registro, inclusive os de RH
  auditLogs: "cópias de dados de qualquer tabela",
  // conversas com o assistente
  aiChatSessions: "conversa pessoal",
  aiChatMessages: "conversa pessoal",
  // RH: salário, CPF, pensão, ponto com localização. Quem testa RH cadastra dados de teste.
  // O ponto mora no componente @upcraft/ponto (`_components/ponto`, que não é copiado); as
  // tabelas clock* e timeClockCounters daqui são as do app de antes dele, só lidas pela migração.
  employees: "dado pessoal de RH",
  payrollRuns: "dado pessoal de RH",
  payrollLines: "dado pessoal de RH",
  employeeLoans: "dado pessoal de RH",
  employeeAlimonies: "dado pessoal de RH",
  payrollAlimonyLines: "dado pessoal de RH",
  clockSettings: "ponto",
  clockPersonCpfs: "dado pessoal de RH",
  clockPersonDetails: "dado pessoal de RH",
  timeClockCounters: "ponto",
  clockPunches: "dado pessoal de RH",
  clockRepEvents: "dado pessoal de RH",
  clockDays: "dado pessoal de RH",
  clockScheduleChanges: "ponto",
  clockWorkSchedules: "ponto",
  clockWorkScheduleVersions: "ponto",
  clockPunchRequests: "dado pessoal de RH",
  clockPunchAdjustments: "dado pessoal de RH",
  clockLiveLocations: "dado pessoal de RH",
  clockLocationNotices: "dado pessoal de RH",
  // conferências do relógio do servidor de produção: o staging grava as dele (cron)
  clockServerTimeChecks: "registro do relógio de outro deployment",
  // só aponta para arquivos do storage, que não são copiados
  photoThumbs: "arquivos não copiados",
  // filas e sobras de execução, refeitas pelo próprio deployment
  addressLookupQueue: "fila de trabalho",
  takeoffAgentPassPages: "imagens temporárias",
};

const TABLE_FILES = new Set(["documents.jsonl", "generated_schema.jsonl"]);
const TABLE_LIST = "_tables/documents.jsonl";

/**
 * O que vinha em andamento em produção chega encerrado ao staging. O workflow que conduz uma
 * passada do agente mora no componente (`_components/`), que não é copiado: uma passada ativa
 * ficaria esperando um workflow que não existe, e encerrá-la ou recomeçá-la tentaria cancelá-lo.
 * Do mesmo modo, uma chamada em curso na hora do export nunca termina no staging e seguraria a
 * reserva de orçamento do mês.
 *
 * @type {Record<string, (doc: Record<string, unknown>) => Record<string, unknown>>}
 */
const NORMALIZED_TABLES = {
  takeoffAgentPasses: ({ workflowId: _workflowId, ...pass }) => {
    if (pass.status !== "running" && pass.status !== "awaiting_approval") return pass;
    const { expectedEvent: _expectedEvent, ...rest } = pass;
    return { ...rest, status: "canceled", endedAt: pass.endedAt ?? pass.updatedAt };
  },
  takeoffAgentRuns: (run) => ({
    ...run,
    inFlightCalls: 0,
    ...(run.status === "running"
      ? { status: "aborted", endedAt: run.endedAt ?? run.updatedAt }
      : {}),
  }),
  takeoffAgentMonthlyUsage: (usage) => ({ ...usage, inFlightCalls: 0 }),
};

/**
 * JSON de um documento como o export do Convex escreve: todo número com casa decimal (`36.0`).
 * Um número sem ela é lido na importação como inteiro de 64 bits e recusado pelo schema.
 */
function snapshotJson(value) {
  if (typeof value === "number") {
    const text = JSON.stringify(value);
    return /^-?\d+$/.test(text) ? `${text}.0` : text;
  }
  if (Array.isArray(value)) return `[${value.map(snapshotJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const fields = Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}:${snapshotJson(item)}`);
    return `{${fields.join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Aplica `normalize` a cada documento de um `documents.jsonl`; a linha que não muda fica como veio. */
function rewriteDocuments(bytes, normalize) {
  const lines = new TextDecoder()
    .decode(bytes)
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const doc = JSON.parse(line);
      const normalized = snapshotJson(normalize(doc));
      return normalized === snapshotJson(doc) ? line : normalized;
    });
  return new TextEncoder().encode(lines.map((line) => `${line}\n`).join(""));
}

/**
 * Filtra os arquivos de um snapshot do Convex (`{ caminho: bytes }`, como o fflate devolve) e
 * deixa só o que o staging pode receber: os documentos das tabelas copiadas. Componentes
 * (`_components/`, o estado dos workflows) e arquivos (`_storage/`) ficam de fora, e o que
 * dependia deles chega encerrado (NORMALIZED_TABLES).
 *
 * As tabelas do schema que não são copiadas entram vazias. Precisam estar no arquivo: a
 * importação recusa um número de tabela do snapshot que já pertence, no destino, a uma tabela que
 * ficou de fora. Com todas no arquivo, o destino passa a usar a numeração do snapshot; a tabela
 * do schema que ainda não existe na origem ganha um número novo.
 *
 * @param {Record<string, Uint8Array>} files
 * @returns {{ files: Record<string, Uint8Array>, copied: string[], left: string[] }}
 */
export function filterSnapshot(files) {
  if (!files[TABLE_LIST]) {
    throw new Error(`snapshot sem ${TABLE_LIST}: não parece um export do Convex`);
  }
  const copy = new Set(COPIED_TABLES);
  const schemaTables = [...COPIED_TABLES, ...Object.keys(SKIPPED_TABLES)];
  const encoder = new TextEncoder();
  /** @type {Record<string, Uint8Array>} */
  const kept = {};
  const copied = new Set();
  const left = new Set();

  for (const [path, bytes] of Object.entries(files)) {
    const [top, ...rest] = path.split("/");
    if (!top || rest.length === 0 || top.startsWith("_")) continue; // README, _tables, _components, _storage
    if (!copy.has(top)) {
      left.add(top);
      continue;
    }
    if (rest.length === 1 && TABLE_FILES.has(rest[0])) {
      const normalize = rest[0] === "documents.jsonl" ? NORMALIZED_TABLES[top] : undefined;
      kept[path] = normalize ? rewriteDocuments(bytes, normalize) : bytes;
      copied.add(top);
    }
  }

  // `_tables/documents.jsonl` tem uma linha `{"name":…,"id":…}` por tabela.
  const sourceIds = new Map(
    new TextDecoder()
      .decode(files[TABLE_LIST])
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line))
      .map((table) => [table.name, table.id]),
  );
  let nextId = Math.max(10000, ...sourceIds.values());
  const tableList = schemaTables.map((name) => ({ name, id: sourceIds.get(name) ?? ++nextId }));
  kept[TABLE_LIST] = encoder.encode(tableList.map((table) => `${JSON.stringify(table)}\n`).join(""));
  for (const name of schemaTables) {
    kept[`${name}/documents.jsonl`] ??= encoder.encode("");
  }

  return { files: kept, copied: [...copied].sort(), left: [...left].sort() };
}
