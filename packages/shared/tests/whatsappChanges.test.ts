import { describe, expect, test } from "vitest";
import {
  applyChangedRows,
  changedRows,
  markOf,
  marksOf,
  parseMarks,
} from "../src/whatsapp/changes";

const rows = [
  { id: 1, text: "Oi", sender: { name: "Ana", phone: null } },
  { id: 2, text: "Tudo certo", sender: { name: "Beto", phone: null } },
  { id: 3, text: null, sender: { name: "Caio", phone: "+5511900000000" } },
];

describe("marcas do que a tela já tem", () => {
  test("não dependem da ordem dos campos nem de campo indefinido", () => {
    expect(markOf({ a: 1, b: { c: 2, d: [3] } })).toBe(
      markOf({ b: { d: [3], c: 2, e: undefined }, a: 1 })
    );
  });

  test("mudam com o conteúdo, a ordem das linhas e a continuação da lista", () => {
    const marks = marksOf(rows);
    expect(marks).toHaveLength(15);
    expect(marksOf([rows[0], { ...rows[1], text: "Tudo certo!" }, rows[2]])).not.toBe(marks);
    expect(marksOf([rows[1], rows[0], rows[2]])).not.toBe(marks);
    expect(marksOf(rows, true)).not.toBe(marks);
    expect(parseMarks(marksOf(rows, true)).size).toBe(3);
  });

  test("não colidem numa amostra do tamanho da caixa", () => {
    const marks = new Set(Array.from({ length: 5000 }, (_, id) => markOf({ id, status: "sent" })));
    expect(marks.size).toBe(5000);
  });

  test("a lista remontada é igual à do servidor: linha nova, mudada, movida e retirada", () => {
    const server = [
      { id: 4, text: "Nova", sender: { name: "Duda", phone: null } },
      { ...rows[2], text: "Chegou" },
      rows[0],
    ];
    const changed = changedRows(server, marksOf(rows));
    expect(changed.map((row) => typeof row)).toEqual(["object", "object", "number"]);
    expect(applyChangedRows(rows, changed)).toEqual(server);
  });

  test("sem marcas, tudo vai inteiro", () => {
    expect(changedRows(rows, "")).toEqual(rows);
  });
});
