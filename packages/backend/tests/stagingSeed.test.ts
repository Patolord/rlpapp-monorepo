import { describe, expect, test } from "vitest";
import schema from "../convex/schema";
import {
  COPIED_TABLES,
  SKIPPED_TABLES,
  filterSnapshot,
} from "../scripts/staging-seed-snapshot.mjs";

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array) => new TextDecoder().decode(data);

describe("seed de staging: o que sai de produção", () => {
  test("toda tabela do schema foi decidida: copiada ou deixada de fora", () => {
    const decided = new Set([...COPIED_TABLES, ...Object.keys(SKIPPED_TABLES)]);
    const undecided = Object.keys(schema.tables).filter((table) => !decided.has(table));
    expect(undecided).toEqual([]);
  });

  test("nenhuma tabela está nas duas listas, nem repetida, nem fora do schema", () => {
    const skipped = Object.keys(SKIPPED_TABLES);
    expect(COPIED_TABLES.filter((table) => skipped.includes(table))).toEqual([]);
    expect(new Set(COPIED_TABLES).size).toBe(COPIED_TABLES.length);
    const known = new Set(Object.keys(schema.tables));
    expect([...COPIED_TABLES, ...skipped].filter((table) => !known.has(table))).toEqual([]);
  });

  test("RH, credenciais, aparelhos e auditoria não são copiados", () => {
    for (const table of [
      "employees",
      "payrollLines",
      "employeeAlimonies",
      "clockPunches",
      "clockPersonCpfs",
      "agentTokens",
      "pushTokens",
      "auditLogs",
    ]) {
      expect(COPIED_TABLES).not.toContain(table);
    }
  });

  test("o snapshot filtrado leva os documentos só das tabelas copiadas", () => {
    const snapshot = {
      "README.md": bytes("leia-me"),
      "_tables/documents.jsonl": bytes(
        [
          { name: "projects", id: 10001 },
          { name: "employees", id: 10002 },
          { name: "tabelaAntiga", id: 10003 },
          { name: "users", id: 10004 },
        ]
          .map((line) => `${JSON.stringify(line)}\n`)
          .join("")
      ),
      "projects/documents.jsonl": bytes('{"_id":"p1","name":"Obra"}\n'),
      "projects/generated_schema.jsonl": bytes('"uniform"\n'),
      "users/documents.jsonl": bytes('{"_id":"u1","name":"Ana"}\n'),
      "employees/documents.jsonl": bytes('{"_id":"e1","cpf":"000"}\n'),
      "employees/generated_schema.jsonl": bytes('"uniform"\n'),
      "tabelaAntiga/documents.jsonl": bytes('{"_id":"x1"}\n'),
      "_components/workflow/steps/documents.jsonl": bytes('{"_id":"s1"}\n'),
      "_storage/documents.jsonl": bytes('{"_id":"f1"}\n'),
    };

    const filtered = filterSnapshot(snapshot);
    const paths = Object.keys(filtered.files);

    expect(filtered.copied).toEqual(["projects", "users"]);
    expect(filtered.left).toEqual(["employees", "tabelaAntiga"]);
    expect(text(filtered.files["projects/documents.jsonl"])).toContain("Obra");
    expect(text(filtered.files["users/documents.jsonl"])).toContain("Ana");
    // RH entra vazio; tabela fora do schema, componentes e storage não entram
    expect(text(filtered.files["employees/documents.jsonl"])).toBe("");
    expect(paths).not.toContain("employees/generated_schema.jsonl");
    expect(paths.some((path) => path.startsWith("tabelaAntiga/"))).toBe(false);
    expect(paths.some((path) => path.startsWith("_components/"))).toBe(false);
    expect(paths.some((path) => path.startsWith("_storage/"))).toBe(false);
    expect(paths).not.toContain("README.md");
    // nenhum dado de RH em arquivo nenhum
    expect(Object.values(filtered.files).some((data) => text(data).includes("cpf"))).toBe(false);
  });

  test("todas as tabelas do schema vão no arquivo, com a numeração da origem e sem repetir", () => {
    const filtered = filterSnapshot({
      "_tables/documents.jsonl": bytes(
        '{"name":"projects","id":10007}\n{"name":"employees","id":10090}\n{"name":"tabelaAntiga","id":10091}\n'
      ),
      "projects/documents.jsonl": bytes('{"_id":"p1"}\n'),
    });
    const tables: Array<{ name: string; id: number }> = text(
      filtered.files["_tables/documents.jsonl"]
    )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));

    expect(tables.map((table) => table.name).sort()).toEqual(Object.keys(schema.tables).sort());
    const idOf = (name: string) => tables.find((table) => table.name === name)?.id;
    expect(idOf("projects")).toBe(10007);
    expect(idOf("employees")).toBe(10090);
    // tabela do schema que a origem ainda não tem: número novo, acima dos da origem
    expect(idOf("users")).toBeGreaterThan(10091);
    expect(new Set(tables.map((table) => table.id)).size).toBe(tables.length);
    for (const table of tables) {
      expect(filtered.files[`${table.name}/documents.jsonl`]).toBeDefined();
    }
  });

  test("arquivo que não é um export do Convex é recusado", () => {
    expect(() => filterSnapshot({ "projects/documents.jsonl": bytes("{}\n") })).toThrow(
      /_tables/
    );
  });
});
