import { describe, expect, test } from "vitest";
import { isPackedValue, openPackedValue, packValue, unpackValue } from "../src/packedValue";

const roundTrip = (value: unknown) => unpackValue(JSON.parse(JSON.stringify(packValue(value))));

describe("formato compacto das respostas", () => {
  test.each([
    ["nulo", null],
    ["número", 0],
    ["texto", "obra"],
    ["texto com a marca de referência", ["~", "~0", "~~a", "~", "~0"]],
    ["lista vazia", []],
    ["lista com objetos vazios", [{}, {}]],
    ["objeto vazio", {}],
    ["lista mista", [1, "a", null, { a: 1 }, [2, [3]]]],
    ["listas de números", { cells: [[0, 1], [-1, 2]] }],
    ["linhas com campos diferentes", [{ a: 1 }, { b: null }, { a: null, b: "x" }]],
    ["linha toda nula", [{ a: null, b: null }]],
    ["chaves dinâmicas", { byUser: { "id-1": 2, "id-2": 3 } }],
  ])("ida e volta: %s", (_name, value) => {
    expect(roundTrip(value)).toStrictEqual(value);
  });

  test("campo ausente continua ausente, e nulo continua nulo", () => {
    expect(roundTrip([{ a: 1, b: undefined }, { a: null, b: 2 }])).toStrictEqual([
      { a: 1 },
      { a: null, b: 2 },
    ]);
  });

  test("árvore com nomes, status e ids repetidos fica bem menor", () => {
    const tree = {
      name: "Residencial Exemplo",
      floors: Array.from({ length: 10 }, (_, floor) => ({
        label: `${floor}º andar`,
        equipment: Array.from({ length: 20 }, (_, item) => ({
          _id: `item-${floor}-${item}`.padEnd(32, "0"),
          systemId: `sistema-${item % 4}`.padEnd(32, "0"),
          status: item % 2 ? "operational" : "installing",
          serialNumber: null,
          deadline: null,
          startupDate: item === 3 ? 1_700_000_000_000 : null,
        })),
      })),
    };
    const packed = packValue(tree);
    expect(isPackedValue(packed)).toBe(true);
    expect(isPackedValue(tree)).toBe(false);
    expect(unpackValue(packed)).toStrictEqual(tree);
    expect(JSON.stringify(packed).length).toBeLessThan(JSON.stringify(tree).length * 0.4);
  });

  test("listas com milhares de textos repetidos respeitam o limite de itens do Convex", () => {
    const rows = Array.from({ length: 8190 }, (_, i) => ({ a: `texto repetido ${i}`, b: `texto repetido ${i}`, c: `outro texto ${i}`, d: `outro texto ${i}` }));
    const packed = packValue(rows);
    expect(packed.strings.length).toBeLessThanOrEqual(8192);
    expect(unpackValue(packed)).toStrictEqual(rows);
  });

  test("abrir a mesma resposta duas vezes devolve o mesmo objeto; o que não é compacto passa direto", () => {
    const packed: unknown = packValue([{ a: 1 }]);
    expect(openPackedValue(packed)).toStrictEqual([{ a: 1 }]);
    expect(openPackedValue(packed)).toBe(openPackedValue(packed));
    const rows = [{ a: 1 }];
    expect(openPackedValue(rows)).toBe(rows);
    expect(openPackedValue(undefined)).toBeUndefined();
  });
});
