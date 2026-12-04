/**
 * The formulas of a worksheet, evaluated the way Excel would show them, for the preview of a
 * workbook built in memory (ExcelJS writes formulas without results; Excel computes them when
 * the file opens). Covers what the budget workbook writes, and a little more: numbers, text,
 * cell references and ranges on the same sheet, `+ - * / ^ &`, comparisons, and the functions
 * in `FUNCTIONS`. Anything else evaluates to `#NOME?`, so a gap shows in the preview instead
 * of a wrong number.
 *
 * Also renders a formula as a Brazilian Excel shows it in its formula bar (`=ARRED(E12*D12;2)`).
 */

/** An Excel error value, shown by its pt-BR code (`#VALOR!`, `#DIV/0!`...). */
export class FormulaError {
  constructor(readonly code: string) {}
}

export type FormulaValue = number | string | boolean | null | FormulaError;

/** What a cell holds before evaluation: a formula (without "=") or a plain value. */
export type RawCell = { formula: string } | number | string | boolean | null;

type Token =
  | { t: "num"; v: number; src: string }
  | { t: "str"; v: string; src: string }
  | { t: "bool"; v: boolean; src: string }
  | { t: "ref"; col: number; row: number; src: string }
  | { t: "fn"; name: string; src: string }
  | { t: "op"; v: string; src: string };

const REF = /^\$?([A-Za-z]{1,3})\$?(\d+)/;
const NUM = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/;
const NAME = /^[A-Za-z_][A-Za-z0-9_.]*/;
const OPS = [
  "<>",
  "<=",
  ">=",
  "+",
  "-",
  "*",
  "/",
  "^",
  "&",
  "=",
  "<",
  ">",
  "(",
  ")",
  ",",
  ":",
  "%",
];

/** Column letters to a 1-based index: A → 1, J → 10, AA → 27. */
export function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

/** A 1-based column index to its letters: 1 → A, 27 → AA. */
export function colLetters(col: number): string {
  let s = "";
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  }
  return s;
}

function tokenize(formula: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < formula.length) {
    const rest = formula.slice(i);
    const ch = rest[0];
    if (ch === " ") {
      i += 1;
      continue;
    }
    if (ch === '"') {
      let j = 1;
      let v = "";
      for (; j < rest.length; j++) {
        if (rest[j] === '"') {
          if (rest[j + 1] === '"') {
            v += '"';
            j += 1;
          } else break;
        } else v += rest[j];
      }
      if (j >= rest.length) throw new FormulaError("#VALOR!");
      out.push({ t: "str", v, src: rest.slice(0, j + 1) });
      i += j + 1;
      continue;
    }
    const num = NUM.exec(rest);
    if (num) {
      out.push({ t: "num", v: Number(num[0]), src: num[0] });
      i += num[0].length;
      continue;
    }
    const name = NAME.exec(rest);
    if (name) {
      const after = rest.slice(name[0].length).trimStart();
      const ref = REF.exec(rest);
      if (after.startsWith("(")) {
        out.push({ t: "fn", name: name[0].toUpperCase(), src: name[0] });
      } else if (ref && ref[0].length >= name[0].length) {
        out.push({ t: "ref", col: colIndex(ref[1]), row: Number(ref[2]), src: ref[0] });
        i += ref[0].length;
        continue;
      } else if (/^(TRUE|FALSE)$/i.test(name[0])) {
        out.push({ t: "bool", v: name[0].toUpperCase() === "TRUE", src: name[0] });
      } else {
        // a defined name or another sheet: not something the preview resolves
        throw new FormulaError("#NOME?");
      }
      i += name[0].length;
      continue;
    }
    if (ch === "$") {
      const ref = REF.exec(rest);
      if (!ref) throw new FormulaError("#NOME?");
      out.push({ t: "ref", col: colIndex(ref[1]), row: Number(ref[2]), src: ref[0] });
      i += ref[0].length;
      continue;
    }
    const op = OPS.find((o) => rest.startsWith(o));
    if (!op) throw new FormulaError("#NOME?");
    out.push({ t: "op", v: op, src: op });
    i += op.length;
  }
  return out;
}

type Node =
  | { k: "lit"; v: FormulaValue }
  | { k: "ref"; col: number; row: number }
  | { k: "range"; c1: number; r1: number; c2: number; r2: number }
  | { k: "neg"; e: Node }
  | { k: "pct"; e: Node }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "call"; name: string; args: Node[] };

const BINARY: Record<string, number> = {
  "=": 1,
  "<>": 1,
  "<": 1,
  ">": 1,
  "<=": 1,
  ">=": 1,
  "&": 2,
  "+": 3,
  "-": 3,
  "*": 4,
  "/": 4,
  "^": 5,
};

function parse(tokens: Token[]): Node {
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (v: string) => {
    const t = tokens[pos];
    return t?.t === "op" && t.v === v;
  };
  const expect = (v: string) => {
    if (!isOp(v)) throw new FormulaError("#VALOR!");
    pos += 1;
  };

  const primary = (): Node => {
    const t = peek();
    if (!t) throw new FormulaError("#VALOR!");
    pos += 1;
    if (t.t === "num") return { k: "lit", v: t.v };
    if (t.t === "str") return { k: "lit", v: t.v };
    if (t.t === "bool") return { k: "lit", v: t.v };
    if (t.t === "ref") {
      if (isOp(":")) {
        pos += 1;
        const end = peek();
        if (end?.t !== "ref") throw new FormulaError("#REF!");
        pos += 1;
        return {
          k: "range",
          c1: Math.min(t.col, end.col),
          r1: Math.min(t.row, end.row),
          c2: Math.max(t.col, end.col),
          r2: Math.max(t.row, end.row),
        };
      }
      return { k: "ref", col: t.col, row: t.row };
    }
    if (t.t === "fn") {
      expect("(");
      const args: Node[] = [];
      if (!isOp(")")) {
        for (;;) {
          args.push(isOp(",") || isOp(")") ? { k: "lit", v: null } : expr(0));
          if (isOp(",")) {
            pos += 1;
            continue;
          }
          break;
        }
      }
      expect(")");
      return { k: "call", name: t.name, args };
    }
    if (t.t === "op" && t.v === "(") {
      const e = expr(0);
      expect(")");
      return e;
    }
    if (t.t === "op" && (t.v === "-" || t.v === "+")) {
      // unary minus binds tighter than ^ in Excel: -2^2 = 4
      const e = postfix(primary());
      return t.v === "-" ? { k: "neg", e } : e;
    }
    throw new FormulaError("#VALOR!");
  };

  const postfix = (e: Node): Node => {
    let out = e;
    while (isOp("%")) {
      pos += 1;
      out = { k: "pct", e: out };
    }
    return out;
  };

  const expr = (minPrec: number): Node => {
    let left = postfix(primary());
    for (;;) {
      const t = peek();
      if (t?.t !== "op") break;
      const prec = BINARY[t.v];
      if (prec === undefined || prec < minPrec) break;
      pos += 1;
      // ^ is left-associative in Excel too, so every operator takes prec + 1 on the right
      const right = expr(prec + 1);
      left = { k: "bin", op: t.v, a: left, b: right };
    }
    return left;
  };

  const root = expr(0);
  if (pos !== tokens.length) throw new FormulaError("#VALOR!");
  return root;
}

const isError = (v: unknown): v is FormulaError => v instanceof FormulaError;

function toNumber(v: FormulaValue): number | FormulaError {
  if (isError(v)) return v;
  if (v === null) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  const n = Number(v.replace(",", "."));
  return v.trim() !== "" && Number.isFinite(n) ? n : new FormulaError("#VALOR!");
}

function toText(v: FormulaValue): string {
  if (v === null) return "";
  if (typeof v === "boolean") return v ? "VERDADEIRO" : "FALSO";
  if (typeof v === "number") return String(v).replace(".", ",");
  return String(v);
}

/** Excel's ROUND: half away from zero, without the binary drift of 1.005 * 100. */
export function excelRound(x: number, digits: number): number {
  const f = 10 ** Math.trunc(digits);
  const scaled = Math.abs(x) * f;
  const r = Math.round(scaled + scaled * Number.EPSILON * 4);
  return (Math.sign(x) * r) / f;
}

function compare(a: FormulaValue, b: FormulaValue): number {
  const norm = (v: FormulaValue) => (v === null ? (typeof (a ?? b) === "string" ? "" : 0) : v);
  const x = norm(a);
  const y = norm(b);
  if (typeof x === "number" && typeof y === "number") return x - y;
  if (typeof x === "string" && typeof y === "string") {
    return x.toLowerCase().localeCompare(y.toLowerCase());
  }
  // Excel orders numbers < text < booleans
  const rank = (v: unknown) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);
  if (rank(x) !== rank(y)) return rank(x) - rank(y);
  return Number(x) - Number(y);
}

type Read = (col: number, row: number) => FormulaValue;

/** Every number an argument contributes to SUM/MIN/MAX: ranges skip text and blanks. */
function numbersOf(
  args: Node[],
  read: Read,
  ev: (n: Node) => FormulaValue,
): number[] | FormulaError {
  const out: number[] = [];
  for (const a of args) {
    if (a.k === "range") {
      for (let r = a.r1; r <= a.r2; r++) {
        for (let c = a.c1; c <= a.c2; c++) {
          const v = read(c, r);
          if (isError(v)) return v;
          if (typeof v === "number") out.push(v);
        }
      }
      continue;
    }
    const v = ev(a);
    if (a.k === "ref" && (typeof v === "string" || v === null || typeof v === "boolean")) continue;
    const n = toNumber(v);
    if (isError(n)) return n;
    out.push(n);
  }
  return out;
}

type Fn = (args: Node[], read: Read, ev: (n: Node) => FormulaValue) => FormulaValue;

const FUNCTIONS: Record<string, Fn> = {
  SUM: (args, read, ev) => {
    const ns = numbersOf(args, read, ev);
    return isError(ns) ? ns : ns.reduce((s, n) => s + n, 0);
  },
  MIN: (args, read, ev) => {
    const ns = numbersOf(args, read, ev);
    return isError(ns) ? ns : ns.length === 0 ? 0 : Math.min(...ns);
  },
  MAX: (args, read, ev) => {
    const ns = numbersOf(args, read, ev);
    return isError(ns) ? ns : ns.length === 0 ? 0 : Math.max(...ns);
  },
  ROUND: (args, _read, ev) => {
    if (args.length !== 2) return new FormulaError("#VALOR!");
    const x = toNumber(ev(args[0]));
    const d = toNumber(ev(args[1]));
    if (isError(x)) return x;
    if (isError(d)) return d;
    return excelRound(x, d);
  },
  ABS: (args, _read, ev) => {
    if (args.length !== 1) return new FormulaError("#VALOR!");
    const x = toNumber(ev(args[0]));
    return isError(x) ? x : Math.abs(x);
  },
  IF: (args, _read, ev) => {
    if (args.length < 2 || args.length > 3) return new FormulaError("#VALOR!");
    const cond = ev(args[0]);
    if (isError(cond)) return cond;
    const truthy = typeof cond === "string" ? null : Boolean(cond);
    if (truthy === null) return new FormulaError("#VALOR!");
    if (truthy) return ev(args[1]) ?? 0;
    return args.length === 3 ? (ev(args[2]) ?? 0) : false;
  },
};

function evaluate(node: Node, read: Read): FormulaValue {
  const ev = (n: Node) => evaluate(n, read);
  switch (node.k) {
    case "lit":
      return node.v;
    case "ref":
      return read(node.col, node.row);
    case "range":
      // a bare range outside a function: Excel's implicit intersection, rarely meant
      return new FormulaError("#VALOR!");
    case "neg": {
      const n = toNumber(ev(node.e));
      return isError(n) ? n : -n;
    }
    case "pct": {
      const n = toNumber(ev(node.e));
      return isError(n) ? n : n / 100;
    }
    case "call": {
      const fn = FUNCTIONS[node.name];
      return fn ? fn(node.args, read, ev) : new FormulaError("#NOME?");
    }
    case "bin": {
      const a = ev(node.a);
      const b = ev(node.b);
      if (isError(a)) return a;
      if (isError(b)) return b;
      if (node.op === "&") return toText(a) + toText(b);
      if (BINARY[node.op] === 1) {
        const c = compare(a, b);
        switch (node.op) {
          case "=":
            return c === 0;
          case "<>":
            return c !== 0;
          case "<":
            return c < 0;
          case ">":
            return c > 0;
          case "<=":
            return c <= 0;
          default:
            return c >= 0;
        }
      }
      const x = toNumber(a);
      const y = toNumber(b);
      if (isError(x)) return x;
      if (isError(y)) return y;
      switch (node.op) {
        case "+":
          return x + y;
        case "-":
          return x - y;
        case "*":
          return x * y;
        case "/":
          return y === 0 ? new FormulaError("#DIV/0!") : x / y;
        default:
          return x ** y;
      }
    }
  }
}

/**
 * Evaluates the cells of one sheet on demand, each once. `raw` reads what a cell holds; a
 * reference loop evaluates to 0, as Excel shows it (after its circular-reference warning).
 */
export function sheetEvaluator(raw: (col: number, row: number) => RawCell): Read {
  const done = new Map<string, FormulaValue>();
  const busy = new Set<string>();
  const read: Read = (col, row) => {
    const key = `${col}:${row}`;
    const hit = done.get(key);
    if (hit !== undefined) return hit;
    const cell = raw(col, row);
    if (cell === null || typeof cell !== "object") return cell;
    if (busy.has(key)) return 0;
    busy.add(key);
    let v: FormulaValue;
    try {
      v = evaluate(parse(tokenize(cell.formula)), read);
    } catch (e) {
      v = isError(e) ? e : new FormulaError("#VALOR!");
    }
    busy.delete(key);
    // a formula that points at a blank cell shows 0, not blank
    const shown = v === null ? 0 : v;
    done.set(key, shown);
    return shown;
  };
  return read;
}

const PT_BR_NAMES: Record<string, string> = {
  SUM: "SOMA",
  ROUND: "ARRED",
  IF: "SE",
  MIN: "MÍNIMO",
  MAX: "MÁXIMO",
  ABS: "ABS",
};

/** The formula as a Brazilian Excel writes it: `=ARRED(E12*D12;2)`. */
export function localizeFormula(formula: string): string {
  let tokens: Token[];
  try {
    tokens = tokenize(formula);
  } catch {
    return `=${formula}`;
  }
  const parts = tokens.map((t) => {
    if (t.t === "fn") return PT_BR_NAMES[t.name] ?? t.src;
    if (t.t === "num") return t.src.replace(".", ",");
    if (t.t === "op" && t.v === ",") return ";";
    if (t.t === "bool") return t.v ? "VERDADEIRO" : "FALSO";
    return t.src;
  });
  return `=${parts.join("")}`;
}
