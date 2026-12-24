/**
 * Formato compacto para respostas grandes do Convex, que reenvia a resposta
 * inteira a cada mudança e sem compressão no websocket.
 *
 * - objeto vira lista de valores; os nomes dos campos vão uma vez, em `shapes`;
 * - campos quase sempre nulos ficam no fim da linha, e os nulos do fim não vão;
 * - texto repetido (ids, status, nomes) vai uma vez, em `strings`, e nas linhas
 *   entra a posição dele: `~0`, `~1`…
 *
 * `unpackValue(packValue(x))` devolve um valor igual a `x`.
 */
export type PackedValue = {
  packed: 1;
  shapes: string[][];
  strings: string[];
  value: unknown;
};

/** Marca texto que não é literal: `~<base36>` aponta para `strings`. */
const REF = "~";
/** Campo ausente (`undefined`), diferente de campo nulo. */
const MISSING = REF;
/** Começo de lista comum. Tabela usa a forma + 1; objeto solto, o negativo. */
const LIST = 0;
/** O Convex aceita até 8192 itens por lista. */
const MAX_STRINGS = 8000;

type PlainObject = Record<string, unknown>;

function isPlainObject(value: unknown): value is PlainObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype || Object.getPrototypeOf(proto) === null;
}

const definedKeys = (row: PlainObject) => Object.keys(row).filter((key) => row[key] !== undefined);

/** Lista em que tudo é objeto: vira tabela, com a união dos campos das linhas. */
function isTable(value: unknown[]): value is PlainObject[] {
  return value.length > 0 && value.every(isPlainObject);
}

function rowsKeys(rows: PlainObject[]): string[] {
  const keys = new Set<string>();
  for (const row of rows) for (const key of definedKeys(row)) keys.add(key);
  return [...keys].sort();
}

const encodeLiteral = (text: string) => (text.startsWith(REF) ? REF + text : text);

export function packValue(value: unknown): PackedValue {
  const uses = new Map<string, number>();
  const shapes = new Map<string, { index: number; keys: string[]; nulls: Map<string, number> }>();

  function shapeOf(rows: PlainObject[]) {
    const keys = rowsKeys(rows);
    const id = JSON.stringify(keys);
    let shape = shapes.get(id);
    if (!shape) {
      shape = { index: shapes.size, keys, nulls: new Map(keys.map((key) => [key, 0])) };
      shapes.set(id, shape);
    }
    return shape;
  }

  // 1ª passada: quantas vezes cada texto aparece e quais campos vivem nulos.
  function visit(node: unknown): void {
    if (typeof node === "string") {
      uses.set(node, (uses.get(node) ?? 0) + 1);
    } else if (Array.isArray(node)) {
      if (isTable(node)) visitRows(node);
      else node.forEach(visit);
    } else if (isPlainObject(node)) {
      visitRows([node]);
    }
  }
  function visitRows(rows: PlainObject[]) {
    const shape = shapeOf(rows);
    for (const row of rows) {
      for (const key of shape.keys) {
        const cell = row[key];
        if (cell === null) shape.nulls.set(key, (shape.nulls.get(key) ?? 0) + 1);
        else if (cell !== undefined) visit(cell);
      }
    }
  }
  visit(value);

  for (const shape of shapes.values()) {
    const { nulls } = shape;
    shape.keys = [...shape.keys].sort((a, b) => (nulls.get(a) ?? 0) - (nulls.get(b) ?? 0));
  }

  // Vale a pena quando a posição (uns 6 caracteres com aspas) sai mais barata.
  const REF_COST = 6;
  const strings = [...uses]
    .filter(([text, count]) => count * (text.length + 2 - REF_COST) > text.length + 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_STRINGS)
    .map(([text]) => text);
  const refs = new Map(strings.map((text, index) => [text, REF + index.toString(36)]));

  // 2ª passada: escreve.
  function encode(node: unknown): unknown {
    if (typeof node === "string") return refs.get(node) ?? encodeLiteral(node);
    if (Array.isArray(node)) {
      if (!isTable(node)) return [LIST, ...node.map(encode)];
      const shape = shapeOf(node);
      return [shape.index + 1, ...node.map((row) => encodeRow(row, shape.keys))];
    }
    if (isPlainObject(node)) {
      const shape = shapeOf([node]);
      return [-(shape.index + 1), ...encodeRow(node, shape.keys)];
    }
    return node;
  }
  function encodeRow(row: PlainObject, keys: string[]): unknown[] {
    const cells = keys.map((key) => (row[key] === undefined ? MISSING : encode(row[key])));
    while (cells.length > 0 && cells[cells.length - 1] === null) cells.pop();
    return cells;
  }

  const encoded = encode(value);
  return { packed: 1, shapes: [...shapes.values()].map((shape) => shape.keys), strings, value: encoded };
}

export function isPackedValue(value: unknown): value is PackedValue {
  return isPlainObject(value) && value.packed === 1 && Array.isArray(value.shapes) && Array.isArray(value.strings);
}

export function unpackValue(packed: PackedValue): unknown {
  const { shapes, strings } = packed;

  function decode(node: unknown): unknown {
    if (typeof node === "string") {
      if (!node.startsWith(REF)) return node;
      return node.startsWith(REF, 1) ? node.slice(1) : strings[parseInt(node.slice(1), 36)];
    }
    if (!Array.isArray(node)) return node;
    const [head, ...rest] = node as [number, ...unknown[]];
    if (head === LIST) return rest.map(decode);
    const keys = shapes[Math.abs(head) - 1]!;
    if (head < 0) return decodeRow(rest, keys);
    return rest.map((cells) => decodeRow(cells as unknown[], keys));
  }
  function decodeRow(cells: unknown[], keys: string[]): PlainObject {
    const row: PlainObject = {};
    keys.forEach((key, index) => {
      const cell = index < cells.length ? cells[index] : null;
      if (cell !== MISSING) row[key] = decode(cell);
    });
    return row;
  }

  return decode(packed.value);
}

const opened = new WeakMap<PackedValue, unknown>();

/**
 * O valor de uma resposta que pode ter vindo compacta. A mesma resposta
 * devolve sempre o mesmo objeto, para não refazer telas nem `useMemo`.
 */
export function openPackedValue<T>(result: T): T {
  if (!isPackedValue(result)) return result;
  if (!opened.has(result)) opened.set(result, unpackValue(result));
  return opened.get(result) as T;
}
