import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import type { ServiceOrderType } from "@rlpapp/shared/manutencao/serviceOrders";
import type { FunctionArgs } from "convex/server";

export type PickedCustomer = { _id: Id<"customers">; name: string };

// Planilha de tarefas do Auvo (Relatórios → Tarefa → Download → Excel). O manual
// deles não diz os nomes das colunas: o app sugere cada uma e a pessoa confirma.

export type ImportedVisit = FunctionArgs<typeof api.serviceOrderImport.run>["visits"][number];

export type AuvoField =
  | "taskId"
  | "date"
  | "customer"
  | "type"
  | "status"
  | "technician"
  | "checkIn"
  | "checkOut"
  | "address"
  | "description"
  | "report"
  | "pending";

export const AUVO_FIELDS: Array<{
  key: AuvoField;
  label: string;
  required?: boolean;
  /** Nomes prováveis da coluna, do mais ao menos específico. */
  names: string[];
}> = [
  {
    key: "taskId",
    label: "Número da tarefa",
    required: true,
    names: ["id da tarefa", "codigo da tarefa", "numero da tarefa", "tarefa id", "id tarefa", "id", "codigo", "numero", "tarefa"],
  },
  {
    key: "date",
    label: "Data",
    required: true,
    names: ["data da tarefa", "data tarefa", "data agendada", "data e hora", "data"],
  },
  {
    key: "customer",
    label: "Cliente",
    required: true,
    names: ["nome do cliente", "cliente", "cliente nome", "local"],
  },
  { key: "type", label: "Tipo", names: ["tipo de tarefa", "tipo da tarefa", "tipo tarefa", "tipo"] },
  {
    key: "status",
    label: "Situação",
    names: ["status da tarefa", "status", "situacao da tarefa", "situacao", "finalizada"],
  },
  {
    key: "technician",
    label: "Técnico",
    names: ["colaborador", "nome do colaborador", "tecnico", "responsavel", "usuario", "atribuido para"],
  },
  {
    key: "checkIn",
    label: "Check-in",
    names: ["data do check in", "check in", "checkin", "hora do check in", "data check in", "hora check in", "inicio"],
  },
  {
    key: "checkOut",
    label: "Check-out",
    names: ["data do check out", "check out", "checkout", "hora do check out", "data check out", "hora check out", "fim", "termino"],
  },
  { key: "address", label: "Endereço", names: ["endereco da tarefa", "endereco", "endereco do cliente"] },
  { key: "description", label: "Orientação", names: ["orientacao", "orientacoes", "descricao", "observacao"] },
  { key: "report", label: "Relato", names: ["relato", "relatorio", "relato da tarefa", "relato do colaborador"] },
  { key: "pending", label: "Pendência", names: ["pendencia", "pendencias", "possui pendencia"] },
];

/** Coluna de cada campo, pela posição na planilha; `null` quando não há. */
export type ColumnMap = Record<AuvoField, number | null>;
export type Cell = string | number | boolean | null | undefined;
export type AuvoSheet = { headers: string[]; rows: Cell[][] };

const plain = (value: Cell): string =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const text = (value: Cell): string => String(value ?? "").trim();

const MAX_HEADER_ROW = 15;

export function suggestColumns(headers: string[]): ColumnMap {
  const names = headers.map(plain);
  const used = new Set<number>();
  const columns = {} as ColumnMap;
  for (const { key, names: known } of AUVO_FIELDS) {
    const index = known.map((name) => names.indexOf(name)).find((at) => at >= 0 && !used.has(at));
    if (index !== undefined) used.add(index);
    columns[key] = index ?? null;
  }
  return columns;
}

/** Acha o cabeçalho, que pode vir depois do título e dos filtros do relatório. */
export function readSheet(matrix: Cell[][]): AuvoSheet {
  let headerAt = 0;
  let best = 0;
  for (const [index, row] of matrix.slice(0, MAX_HEADER_ROW).entries()) {
    const known = Object.values(suggestColumns(row.map(text))).filter((at) => at !== null).length;
    if (known > best) {
      best = known;
      headerAt = index;
    }
  }
  return {
    headers: (matrix[headerAt] ?? []).map(text),
    rows: matrix.slice(headerAt + 1).filter((row) => row.some((cell) => text(cell) !== "")),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Dias entre 30/12/1899, o zero do Excel, e 1/1/1970. */
const EXCEL_EPOCH_DAYS = 25_569;
/** O Auvo grava no horário de São Paulo, UTC-3 o ano todo desde 2019. */
const SAO_PAULO_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Relógio de parede: o dia (ms em UTC, à meia-noite) e a hora; um dos dois pode faltar. */
type WallClock = { day: number | null; time: number | null };

function readClock(value: Cell): WallClock | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    const whole = Math.floor(value);
    const time = Math.round((value - whole) * 86_400) * 1000;
    if (whole === 0) return { day: null, time };
    return { day: (whole - EXCEL_EPOCH_DAYS) * DAY_MS, time: time === 0 ? null : time };
  }
  const written = text(value);
  const hour = /(?:^|[\sT])(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(written);
  if (hour && (Number(hour[1]) > 23 || Number(hour[2]) > 59)) return null;
  const time = hour
    ? (Number(hour[1]) * 3600 + Number(hour[2]) * 60 + Number(hour[3] ?? 0)) * 1000
    : null;
  const brazilian = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?!\d)/.exec(written);
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(written);
  if (!brazilian && !iso) return time === null ? null : { day: null, time };
  const [year, month, date] = brazilian
    ? [Number(brazilian[3]), Number(brazilian[2]), Number(brazilian[1])]
    : [Number(iso![1]), Number(iso![2]), Number(iso![3])];
  const day = Date.UTC(year < 100 ? 2000 + year : year, month - 1, date);
  // 31/02 e 13/25 "passam" para outro mês: melhor recusar que trocar a data.
  const real = new Date(day);
  if (real.getUTCMonth() !== month - 1 || real.getUTCDate() !== date) return null;
  return { day, time };
}

/** Instante do valor; a coluna só com a hora usa o dia da tarefa. */
function instant(value: Cell, taskDay: number | null): number | null {
  const clock = readClock(value);
  const day = clock?.day ?? taskDay;
  if (!clock || day === null) return null;
  return day + (clock.time ?? 0) + SAO_PAULO_OFFSET_MS;
}

const CLOCK_FIELDS = new Set<AuvoField>(["date", "checkIn", "checkOut"]);

/** Primeiro valor da coluna, com a data como o app a entendeu. */
export function formatSample(sheet: AuvoSheet, index: number, field: AuvoField): string {
  const value = sheet.rows.map((row) => row[index]).find((cell) => text(cell) !== "");
  if (!CLOCK_FIELDS.has(field) || value === undefined) return text(value);
  const clock = readClock(value);
  if (!clock) return `${text(value)} (não é data nem hora)`;
  const iso = new Date((clock.day ?? 0) + (clock.time ?? 0)).toISOString();
  const day = clock.day === null ? "" : iso.slice(0, 10).split("-").reverse().join("/");
  return [day, clock.time === null ? "" : iso.slice(11, 16)].filter(Boolean).join(" ");
}

const TYPES: Array<[RegExp, ServiceOrderType]> = [
  [/pmoc/, "pmoc"],
  [/prevent/, "preventive"],
  [/corret/, "corrective"],
  [/chamad/, "call"],
  [/instala/, "installation"],
  [/analise/, "equipment_analysis"],
  [/visita/, "technical_visit"],
];

const DONE = /finaliz|conclui|check ?out|encerrad|realizad|^sim$/;
const NOT_DONE = /nao (finaliz|conclui|realiz)|cancelad/;
const NO_PENDING = new Set(["", "nao", "n", "0", "false", "falso", "sem pendencia", "nenhuma"]);
const JUST_YES = new Set(["sim", "s", "1", "true", "verdadeiro", "com pendencia"]);

export type SkippedRow = { taskId: string; reason: string };
export type VisitDraft = Omit<ImportedVisit, "customerId" | "technicianId">;
export type AuvoReading = {
  visits: VisitDraft[];
  skipped: SkippedRow[];
  /** Tipos que o app não tem, que entram como visita técnica. */
  unknownTypes: Array<{ name: string; count: number }>;
};

export type ReadOptions = {
  now: number;
  /** Junta ao relato as colunas sem campo, como as respostas dos questionários. */
  keepOtherColumns: boolean;
};

export function readVisits(
  sheet: AuvoSheet,
  columns: ColumnMap,
  { now, keepOtherColumns }: ReadOptions
): AuvoReading {
  const mapped = new Set(Object.values(columns));
  const others = keepOtherColumns
    ? sheet.headers.flatMap((header, index) => (header && !mapped.has(index) ? [{ header, index }] : []))
    : [];
  const visits: VisitDraft[] = [];
  const skipped: SkippedRow[] = [];
  const unknown = new Map<string, number>();
  const seen = new Set<string>();

  for (const row of sheet.rows) {
    const cell = (key: AuvoField): Cell => {
      const index = columns[key];
      return index === null ? undefined : row[index];
    };
    const taskId = text(cell("taskId"));
    const skip = (reason: string) => void skipped.push({ taskId: taskId || "sem número", reason });
    if (!taskId) {
      skip("Linha sem o número da tarefa");
      continue;
    }
    if (seen.has(taskId)) {
      skip("Tarefa repetida na planilha");
      continue;
    }
    seen.add(taskId);
    const taskClock = readClock(cell("date"));
    const taskAt = taskClock?.day == null ? null : instant(cell("date"), null);
    if (taskAt === null) {
      skip("Data que o app não entendeu");
      continue;
    }
    const status = plain(cell("status"));
    // Sem a coluna de situação, vale o check-out; sem as duas, a planilha é só de concluídas.
    const finished = status
      ? DONE.test(status) && !NOT_DONE.test(status)
      : columns.checkOut === null || text(cell("checkOut")) !== "";
    if (!finished) {
      skip("Tarefa não concluída no Auvo");
      continue;
    }
    const customerName = text(cell("customer"));
    if (!customerName) {
      skip("Linha sem cliente");
      continue;
    }
    const checkInAt = instant(cell("checkIn"), taskClock!.day);
    const checkOutAt = instant(cell("checkOut"), taskClock!.day);
    const date = checkInAt ?? taskAt;
    if (Math.max(date, checkOutAt ?? 0) > now) {
      skip("Data no futuro");
      continue;
    }
    const typeName = text(cell("type"));
    const type = TYPES.find(([pattern]) => pattern.test(plain(typeName)))?.[1];
    if (!type) {
      const name = typeName || "Sem tipo";
      unknown.set(name, (unknown.get(name) ?? 0) + 1);
    }
    const pending = plain(cell("pending"));
    const report = [
      text(cell("report")),
      ...others.flatMap(({ header, index }) =>
        text(row[index]) ? [`${header}: ${text(row[index])}`] : []
      ),
    ];
    visits.push({
      taskId,
      type: type ?? "technical_visit",
      date,
      // Só o dia, sem hora combinada, já está no check-in.
      scheduledFor: checkInAt === null || taskClock!.time !== null ? taskAt : undefined,
      checkInAt: checkInAt ?? undefined,
      // Um check-out antes do check-in é coluna trocada ou visita que virou o dia.
      checkOutAt: checkOutAt !== null && checkOutAt >= date ? checkOutAt : undefined,
      customerName,
      address: text(cell("address")) || undefined,
      technicianName: text(cell("technician")) || undefined,
      description: text(cell("description")) || undefined,
      report: report.filter(Boolean).join("\n") || undefined,
      pendingNote: NO_PENDING.has(pending)
        ? undefined
        : JUST_YES.has(pending)
          ? "Pendência marcada no Auvo, sem descrição na planilha"
          : text(cell("pending")),
    });
  }
  return {
    visits,
    skipped,
    unknownTypes: [...unknown].map(([name, count]) => ({ name, count })),
  };
}

/** Nome na planilha → quem é no app. */
export type Matches = {
  customers: Map<string, PickedCustomer>;
  technicians: Map<string, Id<"users">>;
};

export function linkVisits(visits: VisitDraft[], matches: Matches): ImportedVisit[] {
  return visits.map((visit) => ({
    ...visit,
    customerId: matches.customers.get(visit.customerName)?._id,
    technicianId: visit.technicianName ? matches.technicians.get(visit.technicianName) : undefined,
  }));
}

/** Quantas vezes cada valor aparece, do mais frequente ao menos. */
export function countBy<T>(items: T[], key: (item: T) => string): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

/** Lê a primeira aba do arquivo. Datas vêm como o Excel as guarda, sem passar pelo formato americano. */
export async function openAuvoFile(file: File): Promise<AuvoSheet> {
  const { read, utils } = await import("xlsx");
  const workbook = read(await file.arrayBuffer(), { type: "array", raw: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0] ?? ""];
  if (!sheet) return { headers: [], rows: [] };
  return readSheet(utils.sheet_to_json<Cell[]>(sheet, { header: 1, defval: "", raw: true }));
}
