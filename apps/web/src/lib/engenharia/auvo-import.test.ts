import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { describe, expect, test } from "vitest";
import { utils, write } from "xlsx";

import {
  formatSample,
  linkVisits,
  openAuvoFile,
  readSheet,
  readVisits,
  suggestColumns,
  type Cell,
} from "./auvo-import";

const NOW = Date.UTC(2026, 11, 21, 13);
/** 10/12/2026 às h:m em São Paulo. */
const at = (hour: number, minute = 0) => Date.UTC(2026, 11, 10, hour + 3, minute);

const HEADERS = [
  "ID da Tarefa",
  "Data da Tarefa",
  "Cliente",
  "Tipo de Tarefa",
  "Status",
  "Colaborador",
  "Check-in",
  "Check-out",
  "Endereço",
  "Orientação",
  "Relato",
  "Pendência",
  "Filtro limpo?",
];
const row = (over: Record<string, Cell> = {}): Cell[] => {
  const base: Record<string, Cell> = {
    "ID da Tarefa": 101,
    "Data da Tarefa": "10/12/2026",
    Cliente: "Farmácias Aurora",
    "Tipo de Tarefa": "Preventiva Mensal",
    Status: "Finalizada",
    ...over,
  };
  return HEADERS.map((header) => base[header] ?? "");
};
const read = (rows: Cell[][], keepOtherColumns = false) => {
  const sheet = readSheet([HEADERS, ...rows]);
  return readVisits(sheet, suggestColumns(sheet.headers), { now: NOW, keepOtherColumns });
};

describe("planilha do Auvo", () => {
  test("acha o cabeçalho depois do título e sugere as colunas", () => {
    const sheet = readSheet([["Relatório de tarefas"], ["Período", "2026"], HEADERS, row(), ["", ""]]);
    expect(sheet.rows).toHaveLength(1);
    expect(suggestColumns(sheet.headers)).toEqual({
      taskId: 0,
      date: 1,
      customer: 2,
      type: 3,
      status: 4,
      technician: 5,
      checkIn: 6,
      checkOut: 7,
      address: 8,
      description: 9,
      report: 10,
      pending: 11,
    });
  });

  test("lê a visita com data e hora de São Paulo", () => {
    const { visits, skipped } = read([
      row({
        "Check-in": "10/12/2026 08:15",
        "Check-out": "09:40",
        Colaborador: "Bruno Lima",
        Pendência: "Trocar correia",
      }),
    ]);
    expect(skipped).toEqual([]);
    expect(visits).toMatchObject([
      {
        taskId: "101",
        type: "preventive",
        date: at(8, 15),
        checkInAt: at(8, 15),
        checkOutAt: at(9, 40),
        customerName: "Farmácias Aurora",
        technicianName: "Bruno Lima",
        pendingNote: "Trocar correia",
      },
    ]);
  });

  test("datas numéricas do Excel e ISO dão o mesmo dia que a brasileira", () => {
    const serial = Date.UTC(2026, 11, 10) / 86_400_000 + 25_569;
    const { visits } = read([
      row({ "Data da Tarefa": serial, "Check-in": 0.34375 }),
      row({ "ID da Tarefa": 102, "Data da Tarefa": "2026-12-10T08:15:00" }),
      row({ "ID da Tarefa": 103, "Data da Tarefa": "10/12/26 8:15" }),
    ]);
    expect(visits.map((visit) => visit.date)).toEqual([at(8, 15), at(8, 15), at(8, 15)]);
  });

  test("guarda a hora marcada, e o dia só quando não há check-in", () => {
    const { visits } = read([
      row({ "Data da Tarefa": "10/12/2026 08:00", "Check-in": "08:15" }),
      row({ "ID da Tarefa": 102, "Check-in": "08:15" }),
      row({ "ID da Tarefa": 103 }),
    ]);
    expect(visits.map((visit) => visit.scheduledFor)).toEqual([at(8), undefined, at(0)]);
  });

  test("diz por que cada linha fica de fora", () => {
    const { visits, skipped } = read([
      row({ "ID da Tarefa": "" }),
      row(),
      row(),
      row({ "ID da Tarefa": 102, "Data da Tarefa": "31/02/2026" }),
      row({ "ID da Tarefa": 103, Status: "Não finalizada" }),
      row({ "ID da Tarefa": 104, Status: "Aberta" }),
      row({ "ID da Tarefa": 105, Cliente: " " }),
      row({ "ID da Tarefa": 106, "Data da Tarefa": "10/01/2027" }),
    ]);
    expect(visits).toHaveLength(1);
    expect(skipped).toEqual([
      { taskId: "sem número", reason: "Linha sem o número da tarefa" },
      { taskId: "101", reason: "Tarefa repetida na planilha" },
      { taskId: "102", reason: "Data que o app não entendeu" },
      { taskId: "103", reason: "Tarefa não concluída no Auvo" },
      { taskId: "104", reason: "Tarefa não concluída no Auvo" },
      { taskId: "105", reason: "Linha sem cliente" },
      { taskId: "106", reason: "Data no futuro" },
    ]);
  });

  test("sem situação, vale o check-out; sem as duas colunas, tudo é concluído", () => {
    const rows = [row({ Status: "" }), row({ "ID da Tarefa": 102, Status: "", "Check-out": "09:00" })];
    expect(read(rows).visits.map((visit) => visit.taskId)).toEqual(["102"]);
    const sheet = readSheet([HEADERS, ...rows]);
    const columns = { ...suggestColumns(sheet.headers), status: null, checkOut: null };
    expect(readVisits(sheet, columns, { now: NOW, keepOtherColumns: false }).visits).toHaveLength(2);
  });

  test("traduz tipos e pendências, e conta os tipos que o app não tem", () => {
    const { visits, unknownTypes } = read([
      row({ "Tipo de Tarefa": "PMOC mensal", Pendência: "Não" }),
      row({ "ID da Tarefa": 2, "Tipo de Tarefa": "Manutenção Corretiva", Pendência: "Sim" }),
      row({ "ID da Tarefa": 3, "Tipo de Tarefa": "Análise de equipamento" }),
      row({ "ID da Tarefa": 4, "Tipo de Tarefa": "Entrega" }),
    ]);
    expect(visits.map((visit) => [visit.type, visit.pendingNote])).toEqual([
      ["pmoc", undefined],
      ["corrective", "Pendência marcada no Auvo, sem descrição na planilha"],
      ["equipment_analysis", undefined],
      ["technical_visit", undefined],
    ]);
    expect(unknownTypes).toEqual([{ name: "Entrega", count: 1 }]);
  });

  test("junta as outras colunas ao relato só quando pedido", () => {
    const rows = [row({ Relato: "Tudo certo", "Filtro limpo?": "Sim" })];
    expect(read(rows).visits[0].report).toBe("Tudo certo");
    expect(read(rows, true).visits[0].report).toBe("Tudo certo\nFiltro limpo?: Sim");
  });

  test("o exemplo mostra a data como o app a entendeu", () => {
    const serial = Date.UTC(2026, 11, 10) / 86_400_000 + 25_569;
    const sheet = readSheet([HEADERS, row({ "Data da Tarefa": serial, "Check-in": "ontem" })]);
    expect(formatSample(sheet, 1, "date")).toBe("10/12/2026");
    expect(formatSample(sheet, 6, "checkIn")).toBe("ontem (não é data nem hora)");
  });

  test("liga cada visita ao cliente e ao técnico escolhidos", () => {
    const { visits } = read([row({ Colaborador: "Bruno" }), row({ "ID da Tarefa": 2, Cliente: "Outro" })]);
    const customer = { _id: "c1" as Id<"customers">, name: "Rede Aurora" };
    const linked = linkVisits(visits, {
      customers: new Map([["Farmácias Aurora", customer]]),
      technicians: new Map([["Bruno", "u1" as Id<"users">]]),
    });
    expect(linked.map((visit) => [visit.customerId, visit.technicianId])).toEqual([
      ["c1", "u1"],
      [undefined, undefined],
    ]);
  });

  test("abre um .xlsx de verdade sem trocar dia por mês", async () => {
    const sheet = utils.aoa_to_sheet([HEADERS, row()]);
    sheet.B2 = { t: "n", v: Date.UTC(2026, 11, 10) / 86_400_000 + 25_569, z: "m/d/yy" };
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, sheet, "Tarefas");
    const bytes = write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const opened = await openAuvoFile(new File([bytes], "tarefas.xlsx"));
    expect(formatSample(opened, 1, "date")).toBe("10/12/2026");
  });
});
