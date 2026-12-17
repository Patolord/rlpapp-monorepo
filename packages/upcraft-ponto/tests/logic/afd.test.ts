import { describe, expect, test } from "vitest";
import {
  AFD_RECORD_LENGTH,
  afdClockAdjustmentRecord,
  afdEmployeeRecord,
  afdEmployerRecord,
  afdHeader,
  afdPunchFields,
  afdPunchHash,
  afdPunchRecord,
  afdSensitiveEventRecord,
  afdTrailer,
  buildAfd,
  countAfdRecords,
} from "../../src/logic/afd";
import { crc16Kermit, REP_SIGNATURE_LINE, type RepDeveloper, type RepEmployer } from "../../src/logic/repFiles";
import { sha256Hex } from "../../src/logic/sha256";

const employer: RepEmployer = {
  document: "11222333000181",
  name: "RLP Engenharia Ltda",
  cnoOrCaepf: null,
  inpiNumber: "5120260012345",
};
const developer: RepDeveloper = { document: "11222333000181", name: "RLP Engenharia Ltda", email: "ti@example.com" };
const GENERATED = Date.parse("2026-04-01T09:30:45-03:00");
const CPF = "52998224725";
const RH_CPF = "11144477735";
const at = (time: string) => Date.parse(`2026-03-10T${time}-03:00`);

/** O CRC-16 nos 4 últimos caracteres cobre todo o resto do registro. */
function expectCrc(record: string) {
  expect(record.slice(-4)).toBe(crc16Kermit(record.slice(0, -4)));
}

describe("SHA-256", () => {
  test("vetores de teste do FIPS 180-2", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    // Texto em UTF-8 (acentos e um caractere de 4 bytes), conferido com sha256sum.
    expect(sha256Hex("José da Conceição 🚧")).toBe(
      "23d62e164b9ac74bb0c8e7dd0485b6e3f8a86fa7db3a02ed1e3cae08ad106cab"
    );
  });
});

describe("AFD: cabeçalho e trailer", () => {
  test("cabeçalho de 302 caracteres com CRC", () => {
    const header = afdHeader({ employer, developer, from: "2026-03-01", to: "2026-03-31", generatedAt: GENERATED });
    expect(header).toHaveLength(AFD_RECORD_LENGTH["1"]);
    expect(header.slice(0, 11)).toBe("0000000001" + "1");
    expect(header.slice(11, 25)).toBe("11222333000181");
    expect(header.slice(25, 39)).toBe(" ".repeat(14)); // sem CNO/CAEPF
    expect(header.slice(39, 189).trimEnd()).toBe("RLP Engenharia Ltda");
    expect(header.slice(189, 206)).toBe("5120260012345    ");
    expect(header.slice(206, 226)).toBe("2026-03-012026-03-31");
    expect(header.slice(226, 250)).toBe("2026-04-01T09:30:00-0300");
    expect(header.slice(250, 253)).toBe("004");
    expectCrc(header);
  });

  test("trailer conta cada tipo nas posições do leiaute", () => {
    const trailer = afdTrailer({ "2": 1, "5": 2, "6": 3, "7": 4 });
    expect(trailer).toHaveLength(AFD_RECORD_LENGTH["9"]);
    expect(trailer.slice(0, 9)).toBe("999999999");
    expect(trailer.slice(9, 18)).toBe("000000001"); // tipo 2
    expect(trailer.slice(18, 27)).toBe("000000000"); // tipo 3
    expect(trailer.slice(27, 36)).toBe("000000000"); // tipo 4
    expect(trailer.slice(36, 45)).toBe("000000002"); // tipo 5
    expect(trailer.slice(45, 54)).toBe("000000003"); // tipo 6
    expect(trailer.slice(54, 63)).toBe("000000004"); // tipo 7
    expect(trailer.slice(63)).toBe("9");
  });
});

describe("AFD: registro 2 (empregador)", () => {
  test("campos nas posições do leiaute, com CRC", () => {
    const record = afdEmployerRecord({
      nsr: 1,
      recordedAt: at("08:15:42"),
      responsibleCpf: RH_CPF,
      document: "11222333000181",
      cnoOrCaepf: "123456789012",
      name: "RLP Engenharia Ltda",
      serviceLocation: "Rua das Obras, 100 - São Paulo/SP",
    });
    expect(record).toHaveLength(AFD_RECORD_LENGTH["2"]);
    expect(record.slice(0, 9)).toBe("000000001"); // 001-009 NSR
    expect(record.slice(9, 10)).toBe("2"); // 010 tipo
    expect(record.slice(10, 34)).toBe("2026-03-10T08:15:00-0300"); // 011-034 gravação
    expect(record.slice(34, 48)).toBe("000" + RH_CPF); // 035-048 CPF do responsável (14)
    expect(record.slice(48, 49)).toBe("1"); // 049 CNPJ
    expect(record.slice(49, 63)).toBe("11222333000181"); // 050-063
    expect(record.slice(63, 77)).toBe("00123456789012"); // 064-077 CNO
    expect(record.slice(77, 227).trimEnd()).toBe("RLP Engenharia Ltda"); // 078-227
    expect(record.slice(227, 327).trimEnd()).toBe("Rua das Obras, 100 - São Paulo/SP"); // 228-327
    expectCrc(record); // 328-331
  });

  test("sem CPF do responsável nem CNO: zeros e espaços", () => {
    const record = afdEmployerRecord({
      nsr: 12,
      recordedAt: at("08:15:00"),
      responsibleCpf: null,
      document: "11222333000181",
      cnoOrCaepf: null,
      name: "RLP",
      serviceLocation: null,
    });
    expect(record.slice(34, 48)).toBe("0".repeat(14));
    expect(record.slice(63, 77)).toBe(" ".repeat(14));
    expect(record.slice(227, 327)).toBe(" ".repeat(100));
  });
});

describe("AFD: registro 4 (ajuste do relógio)", () => {
  test("antes, depois e responsável, com CRC", () => {
    const record = afdClockAdjustmentRecord({
      nsr: 7,
      before: at("10:00:00"),
      after: at("10:03:00"),
      responsibleCpf: RH_CPF,
    });
    expect(record).toHaveLength(AFD_RECORD_LENGTH["4"]);
    expect(record.slice(0, 10)).toBe("0000000074");
    expect(record.slice(10, 34)).toBe("2026-03-10T10:00:00-0300");
    expect(record.slice(34, 58)).toBe("2026-03-10T10:03:00-0300");
    expect(record.slice(58, 69)).toBe(RH_CPF);
    expectCrc(record);
  });
});

describe("AFD: registro 5 (empregado)", () => {
  test("inclusão com CPF de 12 posições, nome de 52 e responsável de 11", () => {
    const record = afdEmployeeRecord({
      nsr: 2,
      recordedAt: at("08:20:00"),
      operation: "I",
      cpf: CPF,
      name: "José da Conceição",
      responsibleCpf: RH_CPF,
    });
    expect(record).toHaveLength(AFD_RECORD_LENGTH["5"]);
    expect(record.slice(0, 9)).toBe("000000002"); // 001-009
    expect(record.slice(9, 10)).toBe("5"); // 010
    expect(record.slice(10, 34)).toBe("2026-03-10T08:20:00-0300"); // 011-034
    expect(record.slice(34, 35)).toBe("I"); // 035
    expect(record.slice(35, 47)).toBe("0" + CPF); // 036-047
    expect(record.slice(47, 99)).toBe("José da Conceição".padEnd(52, " ")); // 048-099
    expect(record.slice(99, 103)).toBe("    "); // 100-103 demais dados
    expect(record.slice(103, 114)).toBe(RH_CPF); // 104-114
    expectCrc(record); // 115-118
  });

  test("nome longo é cortado e CPF inválido é recusado", () => {
    const record = afdEmployeeRecord({
      nsr: 3,
      recordedAt: at("08:20:00"),
      operation: "A",
      cpf: CPF,
      name: "N".repeat(80),
      responsibleCpf: null,
    });
    expect(record.slice(47, 99)).toBe("N".repeat(52));
    expect(record.slice(103, 114)).toBe("0".repeat(11));
    expect(() =>
      afdEmployeeRecord({ nsr: 4, recordedAt: 0, operation: "E", cpf: "12345678900", name: "X", responsibleCpf: null })
    ).toThrow("CPF inválido");
  });
});

describe("AFD: registro 6 (evento sensível)", () => {
  test("36 caracteres, sem CRC", () => {
    const record = afdSensitiveEventRecord({ nsr: 9, recordedAt: at("03:10:00"), code: "08" });
    expect(record).toBe("000000009" + "6" + "2026-03-10T03:10:00-0300" + "08");
    expect(record).toHaveLength(AFD_RECORD_LENGTH["6"]);
  });
});

describe("AFD: registro 7 (marcação) e hash", () => {
  const first = {
    nsr: 42,
    punchedAt: at("07:02:10"),
    cpf: CPF,
    recordedAt: at("07:02:11"),
    offline: true,
  };
  const second = { nsr: 43, punchedAt: at("12:00:30"), cpf: CPF, recordedAt: at("12:00:31"), offline: false };

  test("campos 1 a 7 nas posições do leiaute", () => {
    const fields = afdPunchFields(first);
    expect(fields).toBe(
      "000000042" + "7" + "2026-03-10T07:02:00-0300" + "052998224725" + "2026-03-10T07:02:00-0300" + "01" + "1"
    );
    expect(fields).toHaveLength(73);
  });

  test("hash calculado à mão (sha256sum) e encadeado ao registro 7 anterior", () => {
    // printf '%s' "0000000427" "2026-03-10T07:02:00-0300" "052998224725" \
    //   "2026-03-10T07:02:00-0300" "01" "1" | sha256sum
    const firstHash = "ef1071f9fec1e64ff2368d651cd9e8604ec21432958b453a5291b0ebd4d5fbad";
    expect(afdPunchHash(afdPunchFields(first), "")).toBe(firstHash);
    // printf '%s' "0000000437" "2026-03-10T12:00:00-0300" "052998224725" \
    //   "2026-03-10T12:00:00-0300" "01" "0" "<hash do primeiro>" | sha256sum
    expect(afdPunchHash(afdPunchFields(second), firstHash)).toBe(
      "2a17f497aa8106f5801d60005c628c533bd0609235faf63553aac337ebc1143a"
    );
    const record = afdPunchRecord(first, firstHash);
    expect(record).toHaveLength(AFD_RECORD_LENGTH["7"]);
    expect(record.slice(73)).toBe(firstHash);
  });

  test("marcação de quem não tinha CPF sai com zeros (e continua na cadeia)", () => {
    const fields = afdPunchFields({ ...first, cpf: null });
    expect(fields.slice(34, 46)).toBe("0".repeat(12));
    expect(() => afdPunchFields({ ...first, cpf: "11111111111" })).toThrow("CPF inválido");
    expect(() => afdPunchRecord(first, "XYZ")).toThrow("Hash inválido");
  });
});

describe("AFD: arquivo", () => {
  test("linhas em CR LF, registros em ordem e trailer contando os tipos", () => {
    const records = [
      afdEmployerRecord({
        nsr: 1, recordedAt: at("08:00:00"), responsibleCpf: null, document: employer.document,
        cnoOrCaepf: null, name: employer.name, serviceLocation: null,
      }),
      afdEmployeeRecord({
        nsr: 2, recordedAt: at("08:01:00"), operation: "I", cpf: CPF, name: "José", responsibleCpf: null,
      }),
      afdPunchRecord({ nsr: 3, punchedAt: at("08:02:00"), cpf: CPF, recordedAt: at("08:02:00"), offline: false }, "a".repeat(64)),
      afdSensitiveEventRecord({ nsr: 4, recordedAt: at("09:00:00"), code: "07" }),
    ];
    expect(countAfdRecords(records)).toEqual({ "2": 1, "3": 0, "4": 0, "5": 1, "6": 1, "7": 1 });
    const file = buildAfd({ employer, developer, from: "2026-03-10", to: "2026-03-10", generatedAt: GENERATED, records });
    const lines = file.split("\r\n");
    expect(lines).toHaveLength(8); // cabeçalho, 4 registros, trailer, assinatura, vazio após o último CR LF
    expect(lines.slice(1, 5)).toEqual(records);
    expect(lines[5]).toBe(afdTrailer({ "2": 1, "5": 1, "6": 1, "7": 1 }));
    expect(lines[6]).toBe(REP_SIGNATURE_LINE);
    expect(lines[7]).toBe("");
  });
});
