import { describe, expect, test } from "vitest";
import { DEFAULT_WORK_SCHEDULE } from "../src/rh/pontoDay";
import {
  aejDayMarks,
  afdHeader,
  afdPunchFields,
  afdTrailer,
  brtInstant,
  buildAej,
  buildAfd,
  contractualHours,
  crc16Kermit,
  encodeLatin1,
  isValidCnpj,
  isValidCpf,
  latin1Text,
  mergeAejChunks,
  REP_SIGNATURE_LINE,
  repDateTime,
  resolveRepIdentity,
  type RepDeveloper,
  type RepEmployer,
  splitPeriod,
} from "../src/rh/repFiles";

const employer: RepEmployer = {
  document: "11222333000181",
  name: "RLP Engenharia Ltda",
  cnoOrCaepf: null,
  inpiNumber: "5120260012345",
};
const developer: RepDeveloper = { document: "11222333000181", name: "RLP Engenharia Ltda", email: "ti@example.com" };
const GENERATED = Date.parse("2026-04-01T09:30:45-03:00");

describe("campos", () => {
  test("CRC-16/KERMIT do exemplo da portaria", () => {
    expect(crc16Kermit("123456789")).toBe("2189");
  });

  test("data e hora em Brasília com segundos zerados", () => {
    expect(repDateTime(Date.parse("2021-04-27T19:44:31Z"))).toBe("2021-04-27T16:44:00-0300");
    // Depois das 21h em Brasília já é o dia seguinte em UTC.
    expect(repDateTime(Date.parse("2026-03-11T01:10:00Z"))).toBe("2026-03-10T22:10:00-0300");
    expect(brtInstant("2026-03-10", 17 * 60)).toBe(Date.parse("2026-03-10T17:00:00-03:00"));
  });

  test("CPF e CNPJ pelos dígitos verificadores", () => {
    expect(isValidCpf("529.982.247-25")).toBe(true);
    expect(isValidCpf("529.982.247-24")).toBe(false);
    expect(isValidCpf("111.111.111-11")).toBe(false);
    expect(isValidCnpj("11.222.333/0001-81")).toBe(true);
    expect(isValidCnpj("11.222.333/0001-80")).toBe(false);
  });

  test("texto em Latin-1, sem quebra de linha nem pipe", () => {
    expect(latin1Text("José da Conceição | Obra\r\nA")).toBe("José da Conceição Obra A");
    expect(latin1Text("Obra 🚧")).toBe("Obra ?");
    expect([...encodeLatin1("Ação")]).toEqual([0x41, 0xe7, 0xe3, 0x6f]);
  });
});

describe("AFD", () => {
  test("cabeçalho de 302 caracteres com CRC", () => {
    const header = afdHeader({ employer, developer, from: "2026-03-01", to: "2026-03-31", generatedAt: GENERATED });
    expect(header).toHaveLength(302);
    expect(header.slice(0, 11)).toBe("0000000001" + "1");
    expect(header.slice(11, 25)).toBe("11222333000181");
    expect(header.slice(25, 39)).toBe(" ".repeat(14)); // sem CNO/CAEPF
    expect(header.slice(39, 189).trimEnd()).toBe("RLP Engenharia Ltda");
    expect(header.slice(189, 206)).toBe("5120260012345    ");
    expect(header.slice(206, 226)).toBe("2026-03-012026-03-31");
    expect(header.slice(226, 250)).toBe("2026-04-01T09:30:00-0300");
    expect(header.slice(250, 253)).toBe("004");
    expect(header.slice(298)).toBe(crc16Kermit(header.slice(0, 298)));
  });

  test("campos do registro 7 e trailer", () => {
    const fields = afdPunchFields({
      nsr: 42,
      punchedAt: Date.parse("2026-03-10T07:02:10-03:00"),
      cpf: "52998224725",
      recordedAt: Date.parse("2026-03-10T07:02:11-03:00"),
      offline: true,
    });
    expect(fields).toBe(
      "000000042" + "7" + "2026-03-10T07:02:00-0300" + "052998224725" + "2026-03-10T07:02:00-0300" + "01" + "1"
    );
    expect(fields).toHaveLength(73);
    const trailer = afdTrailer({ punches: 3 });
    expect(trailer).toHaveLength(64);
    expect(trailer).toBe("999999999" + "000000000".repeat(5) + "000000003" + "9");
  });

  test("arquivo: linhas em CR LF e assinatura no fim", () => {
    const file = buildAfd({
      employer,
      developer,
      from: "2026-03-01",
      to: "2026-03-31",
      generatedAt: GENERATED,
      punchRecords: ["R1", "R2"],
    });
    const lines = file.split("\r\n");
    expect(lines).toHaveLength(6); // cabeçalho, 2 marcações, trailer, assinatura, vazio após o último CR LF
    expect(lines[1]).toBe("R1");
    expect(lines[3]!.slice(54, 63)).toBe("000000002");
    expect(lines[4]).toBe(REP_SIGNATURE_LINE);
    expect(lines[4]).toHaveLength(100);
    expect(lines[5]).toBe("");
  });
});

describe("AEJ", () => {
  test("almoço no meio da faixa no horário contratual", () => {
    // 07:00–17:00, almoço de 1 h entre 11:00 e 14:00 → 12:00–13:00.
    expect(contractualHours(DEFAULT_WORK_SCHEDULE)).toEqual({
      durationMinutes: 540,
      pairs: [
        [420, 720],
        [780, 1020],
      ],
    });
    expect(contractualHours({ ...DEFAULT_WORK_SCHEDULE, lunchMinutes: 0 })).toEqual({
      durationMinutes: 600,
      pairs: [[420, 1020]],
    });
  });

  test("pares de entrada e saída do dia", () => {
    const at = (h: number, m = 0) => Date.parse(`2026-03-10T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00-03:00`);
    const marks = aejDayMarks(
      [
        { at: at(12), role: "almoco_saida", informed: false, reason: null },
        { at: at(7, 2), role: "entrada", informed: false, reason: null },
        { at: at(7, 3), role: "repetida", informed: false, reason: null },
        { at: at(13), role: "almoco_retorno", informed: false, reason: null },
        { at: at(15), role: "desconsiderada", informed: false, reason: "Teste do app" },
        { at: at(17), role: "saida", informed: true, reason: null },
      ],
      "J1"
    );
    expect(marks.map((mark) => [mark.kind, mark.seq, mark.scheduleCode, mark.reason])).toEqual([
      ["E", 1, "J1", null],
      ["D", 1, null, "Marcação repetida"],
      ["S", 1, null, null],
      ["E", 2, null, null],
      ["D", 2, null, "Teste do app"],
      ["S", 2, null, "Horário informado e aprovado pelo RH"],
    ]);
  });

  test("código do horário na primeira entrada mesmo depois de uma saída sem par; motivo vazio no arquivo cai no padrão", () => {
    const at = (h: number) => Date.parse(`2026-03-10T${String(h).padStart(2, "0")}:00:00-03:00`);
    const marks = aejDayMarks(
      [
        { at: at(6), role: "saida_extra", informed: true, reason: null },
        { at: at(7), role: "entrada", informed: false, reason: null },
        { at: at(8), role: "desconsiderada", informed: false, reason: "|" },
        { at: at(13), role: "entrada_extra", informed: false, reason: null },
      ],
      "J1"
    );
    expect(marks.map((mark) => [mark.kind, mark.seq, mark.scheduleCode, mark.reason])).toEqual([
      ["S", 1, null, "Horário informado e aprovado pelo RH"],
      ["E", 2, "J1", null],
      ["D", 2, null, "Marcação desconsiderada pelo RH"],
      ["E", 3, null, null],
    ]);
  });

  test("mês em semanas, juntado num arquivo só", () => {
    expect(splitPeriod("2026-02-01", "2026-02-28", 7)).toEqual([
      { from: "2026-02-01", to: "2026-02-07" },
      { from: "2026-02-08", to: "2026-02-14" },
      { from: "2026-02-15", to: "2026-02-21" },
      { from: "2026-02-22", to: "2026-02-28" },
    ]);
    expect(splitPeriod("2026-03-30", "2026-03-31", 7)).toEqual([{ from: "2026-03-30", to: "2026-03-31" }]);

    const schedule = { ...DEFAULT_WORK_SCHEDULE };
    const other = { ...DEFAULT_WORK_SCHEDULE, startMinute: DEFAULT_WORK_SCHEDULE.startMinute + 60 };
    const mark = (at: number, scheduleCode: string | null) => ({
      at, kind: "E" as const, seq: 1, informed: false, scheduleCode, reason: null,
    });
    const merged = mergeAejChunks([
      {
        schedules: [{ code: "J1", schedule }],
        people: [{ userId: "u1", name: "Bruno", cpf: "11144477735", marks: [mark(1, "J1")] }],
        missingCpf: [],
      },
      {
        // No segundo trecho a mesma jornada veio com outro código.
        schedules: [{ code: "J1", schedule: other }, { code: "J2", schedule }],
        people: [
          { userId: "u1", name: "Bruno", cpf: "11144477735", marks: [mark(2, "J2"), mark(3, null)] },
          { userId: "u2", name: "Ana", cpf: null, marks: [mark(4, "J1")] },
        ],
        missingCpf: [{ userId: "u2", personName: "Ana" }],
      },
    ]);
    expect(merged.schedules).toEqual([{ code: "J1", schedule }, { code: "J2", schedule: other }]);
    expect(merged.people.map((p) => [p.name, p.marks.map((m) => [m.at, m.scheduleCode])])).toEqual([
      ["Ana", [[4, "J2"]]],
      ["Bruno", [[1, "J1"], [2, "J1"], [3, null]]],
    ]);
    expect(merged.missingCpf).toEqual([{ userId: "u2", personName: "Ana" }]);
  });

  test("arquivo com cabeçalho, REP, vínculos, horários, marcações, programa e trailer", () => {
    const file = buildAej({
      employer: { ...employer, cnoOrCaepf: "123456789012" },
      developer,
      from: "2026-03-10",
      to: "2026-03-10",
      generatedAt: GENERATED,
      schedules: [{ code: "J1", schedule: DEFAULT_WORK_SCHEDULE }],
      people: [
        {
          cpf: "52998224725",
          name: "José | Silva",
          marks: [
            { at: Date.parse("2026-03-10T07:02:00-03:00"), kind: "E", seq: 1, informed: false, scheduleCode: "J1", reason: null },
            { at: Date.parse("2026-03-10T17:00:00-03:00"), kind: "S", seq: 1, informed: true, scheduleCode: null, reason: "Esqueceu" },
          ],
        },
      ],
    });
    expect(file.split("\r\n")).toEqual([
      "01|1|11222333000181||123456789012|RLP Engenharia Ltda|2026-03-10|2026-03-10|2026-04-01T09:30:00-0300|002",
      "02|1|3|5120260012345",
      "03|1|52998224725|José Silva",
      "04|J1|540|0700|1200|1300|1700",
      "05|1|2026-03-10T07:02:00-0300|1|E|1|O|J1|",
      "05|1|2026-03-10T17:00:00-0300||S|1|I||Esqueceu",
      "08|RLP App - Ponto|1.0|1|11222333000181|RLP Engenharia Ltda|ti@example.com",
      "99|1|1|1|1|2|0|0|1",
      REP_SIGNATURE_LINE,
      "",
    ]);
  });
});

describe("identificação", () => {
  test("desenvolvedor é o empregador quando não informado; INPI e assinatura ficam como pendências", () => {
    const resolved = resolveRepIdentity({
      employerDocument: "11222333000181",
      employerName: "RLP Engenharia Ltda",
      cnoOrCaepf: null,
      inpiNumber: null,
      developerDocument: null,
      developerName: null,
      developerEmail: "ti@example.com",
    });
    expect(resolved.blocking).toEqual([]);
    expect(resolved.developer).toEqual(developer);
    expect(resolved.employer?.inpiNumber).toBeNull();
    expect(resolved.unofficial).toHaveLength(2);
  });

  test("a assinatura é de quem desenvolveu cada programa, mesmo quando é terceiro", () => {
    const resolved = resolveRepIdentity({
      employerDocument: employer.document, employerName: employer.name, cnoOrCaepf: null,
      inpiNumber: employer.inpiNumber, developerDocument: "52998224725",
      developerName: "Desenvolvedor", developerEmail: developer.email,
    });
    expect(resolved.unofficial).toHaveLength(1);
    expect(resolved.unofficial[0]).toContain("desenvolvedor do REP assina o AFD");
    expect(resolved.unofficial[0]).toContain("tratamento de ponto assina o AEJ");
  });

  test("sem empregador não gera nenhum; sem e-mail do desenvolvedor só o AEJ fica de fora", () => {
    const resolved = resolveRepIdentity(null);
    expect(resolved.employer).toBeNull();
    expect(resolved.blocking).toHaveLength(1);
    expect(resolved.aejBlocking).toHaveLength(1);

    const noEmail = resolveRepIdentity({
      employerDocument: "11222333000181",
      employerName: "RLP Engenharia Ltda",
      cnoOrCaepf: null,
      inpiNumber: null,
      developerDocument: null,
      developerName: null,
      developerEmail: null,
    });
    expect(noEmail.blocking).toEqual([]);
    expect(noEmail.aejBlocking).toHaveLength(1);
    expect(noEmail.developer?.document).toBe("11222333000181");
  });
});
