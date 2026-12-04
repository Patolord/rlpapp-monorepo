/**
 * Telling when two budget lines written by different hands are the same thing: "Colarinho
 * Ø100mm S/ Reg." in a person's workbook and "Colarinho sem Registro — Ø100mm" from the catalog.
 * A line is read as a family (its first word), its sizes and its other words, and two lines
 * match by those, never by the whole text. Pure; budgetCompare.ts pairs the lines with it.
 *
 * It is a matcher of words, not of meaning: "Ventilador CLD-630, vazão 20.000 m³/h" and "Exaustor
 * — Sicflux TITAN LD 630" are the same fan and do not pair. Such lines show up as one missing
 * and one extra, next to each other in the report for a person to see. The few names known to
 * be one kind of thing are in SAME_THING.
 */
import { foldName } from "../text";

export type UnitClass = "count" | "length" | "weight" | "area" | "other";

/** What kind of quantity a unit counts: lines of different kinds are never the same line. */
export function unitClass(unit: string): UnitClass {
  const u = foldName(unit).replace(/[.\s]/g, "");
  if (/^(pc|pca|pcs|peca|pecas|un|und|unid|cj|conj|jg|vb|verba|gl|bd|rl|rolo)$/.test(u)) {
    return "count";
  }
  if (/^(m|mt|mts|ml|metro|metros)$/.test(u)) return "length";
  if (/^kg$/.test(u)) return "weight";
  if (/^(m2|m²)$/.test(u)) return "area";
  return "other";
}

export interface LineFeatures {
  /** The first word of the description: what the thing is (grelha, exaustor, duto, cobre…). */
  family: string;
  /** Sizes that tell two lines of a family apart: 510x510, d125, 3/8, 9000btu. */
  strong: string[];
  /** The other numbers of the text, with their unit when it has one: 13mm, 11, 3slot. */
  weak: string[];
  /** The other words, without the small ones, in the singular; then codes such as r140. */
  tokens: string[];
}

const STOPWORDS = new Set(
  "de da do das dos para com em ou na no nas nos por ao aos as os tipo ref nominal und unid".split(
    " ",
  ),
);

/**
 * Two words for one kind of thing, the second being the one the features keep: an estimator
 * budgets a "Ventilador" that the catalog sells as an "Exaustor" (a fan either way; the model
 * and the size still have to agree for the lines to pair).
 */
const SAME_THING: Record<string, string> = { ventilador: "exaustor" };

/** What a person abbreviates in a budget line, written out. */
const ABBREVIATIONS: [RegExp, string][] = [
  [/\bs\//g, " sem "],
  [/\bc\//g, " com "],
  [/\bp\//g, " para "],
  [/\breg\./g, " registro "],
  [/\bbalanc\./g, " balanceamento "],
  [/\bcompr\./g, " comprimento "],
  [/\bevap\./g, " evaporadora "],
  [/\bcond\./g, " condensadora "],
  [/\bdim\.?(?=[\s\d])/g, " "],
  [/\b(?:modelo|mod\.)/g, " "],
  [/ø|\bdiametro\b|\bdiam\b\.?|\bd\s*=/g, " diam "],
];

/** "20.000" and "9,000" as thousands, "2,5" as a decimal, "03" as 3. */
function number(raw: string): string {
  const thousands = /^\d{1,3}(?:[.,]\d{3})+$/.test(raw);
  const v = Number(thousands ? raw.replace(/[.,]/g, "") : raw.replace(",", "."));
  return Number.isFinite(v) ? String(v) : raw;
}

const NUM = String.raw`\d+(?:[.,]\d+)*`;

/** The singular of a word, roughly: enough for "dutos flexíveis" to meet "duto flexível". */
function singular(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith("oes")) return `${word.slice(0, -3)}ao`;
  if (word.endsWith("eis")) return `${word.slice(0, -3)}el`;
  if (word.endsWith("ais")) return `${word.slice(0, -3)}al`;
  if (word.endsWith("res") || word.endsWith("zes")) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

export function lineFeatures(description: string): LineFeatures {
  let s = ` ${foldName(description)} `
    // the estimator's own sums: "[(Componentes x 12 m) + 10%]"
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[–—]/g, " ")
    .replace(/\s+/g, " ");
  for (const [pattern, to] of ABBREVIATIONS) s = s.replace(pattern, to);
  const strong: string[] = [];
  const take = (pattern: RegExp, name: (m: string[]) => string) => {
    s = s.replace(pattern, (...args) => {
      strong.push(name(args as string[]));
      return " ";
    });
  };
  take(new RegExp(String.raw`(${NUM})\s*btu(?:\/h)?`, "g"), (m) => `${number(m[1])}btu`);
  // inches: 1 1/4", 1.1/4", 3/8"
  take(/(?<![\d,.])(\d+)[ .](\d+)\/(\d+)\s*(?:"|pol\b)?/g, (m) => `${m[1]} ${m[2]}/${m[3]}`);
  take(/(?<![\d,./])(\d+)\/(\d+)(?![\d/])\s*(?:"|pol\b)?/g, (m) => `${m[1]}/${m[2]}`);
  take(/(?<![\d,.])(\d+)\s*"/g, (m) => `${m[1]}in`);
  // sides: 510x510mm, 3 x 2,5 mm², 2x1; the same whichever side is written first
  take(
    new RegExp(String.raw`(${NUM})\s*[x×]\s*(${NUM})(?:\s*[x×]\s*(${NUM}))?(?:\s*mm[2²]?)?`, "g"),
    (m) =>
      [m[1], m[2], m[3]]
        .filter(Boolean)
        .map((v) => Number(number(v)))
        .sort((a, b) => b - a)
        .join("x"),
  );
  take(new RegExp(String.raw`diam\s*(${NUM})(?:\s*mm)?`, "g"), (m) => `d${number(m[1])}`);

  // codes that are a name, not a size: R140, G4, M5
  const codes: string[] = [];
  s = s.replace(/(?<![a-z0-9])([a-z]{1,4}\d+[a-z0-9]*)(?![a-z0-9])/g, (all, code: string) => {
    if (/^(m2|m3|mm2)$/.test(code)) return all;
    codes.push(code);
    return " ";
  });
  const weak: string[] = [];
  s = s.replace(
    new RegExp(
      String.raw`(${NUM})\s*(mm2|mm²|mm|cm|m3\/h|m³\/h|mmca|cv|hp|tr|pa|kv|kw|slots?|v)?(?![a-z])`,
      "g",
    ),
    (_all, n: string, unit?: string) => {
      const u = (unit ?? "")
        .replace("²", "2")
        .replace("³", "3")
        .replace(/slots$/, "slot");
      weak.push(`${number(n)}${u}`);
      return " ";
    },
  );
  const words = (s.match(/[a-z][a-z]+/g) ?? [])
    .filter((w) => !STOPWORDS.has(w))
    .map((w) => singular(w))
    .map((w) => SAME_THING[w] ?? w);
  const tokens = [...new Set([...words, ...codes])];
  return {
    family: tokens[0] ?? "",
    strong: [...new Set(strong)],
    weak: [...new Set(weak)],
    tokens,
  };
}

/** One letter typed wrong, added or left out. */
function oneEditApart(short: string, long: string): boolean {
  if (long.length - short.length > 1) return false;
  let i = 0;
  while (i < short.length && short[i] === long[i]) i++;
  const rest = short.length === long.length ? i + 1 : i;
  return short.slice(rest) === long.slice(i + 1);
}

/**
 * The same word as two people write it: another ending ("condensador", "condensadora") or a
 * letter off ("refinet", "refnet"). Not one word inside a longer one: "split" is not "splitvent".
 */
export function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < 5) return false;
  return (long.startsWith(short) && long.length - short.length <= 2) || oneEditApart(short, long);
}

const common = (
  a: readonly string[],
  b: readonly string[],
  same: (x: string, y: string) => boolean,
) => a.filter((x) => b.some((y) => same(x, y))).length;

const exact = (x: string, y: string) => x === y;

/** The least score two lines pair with (budgetCompare.ts). */
export const MATCH_SCORE = 0.55;

/**
 * How alike two lines are, 0..1, or null when they cannot be the same line: sizes that tell
 * them apart (a 510x510 grille and a 400x200 one), or no word in common.
 */
export function lineSimilarity(a: LineFeatures, b: LineFeatures): number | null {
  const sharedStrong = common(a.strong, b.strong, exact);
  if (a.strong.length > 0 && b.strong.length > 0 && sharedStrong === 0) return null;
  const shared = common(a.tokens, b.tokens, sameWord);
  if (shared === 0) return null;
  // a catalog name says more than a budget line does ("Tubo de Cobre — 3/8" - Flexível - Parede
  // fina" for "Cobre de 3/8""): the shorter text found whole in the longer weighs the most
  const dice = (2 * shared) / (a.tokens.length + b.tokens.length);
  const within = shared / Math.min(a.tokens.length, b.tokens.length);
  const words = 0.35 * dice + 0.65 * within;

  const sizesA = [...a.strong, ...a.weak];
  const sizesB = [...b.strong, ...b.weak];
  let sizes: number;
  if (sizesA.length === 0 && sizesB.length === 0) sizes = 1;
  else if (sizesA.length === 0 || sizesB.length === 0) sizes = 0.4;
  else {
    sizes = common(sizesA, sizesB, exact) / Math.max(sizesA.length, sizesB.length);
    // the size that names the line is the same: the other numbers are detail
    if (sharedStrong > 0) sizes = Math.max(sizes, 0.6);
  }
  // "Cobre de 3/8"" and "Tubo de Cobre": what the thing is may be the second word of the other
  const leads = (x: LineFeatures, y: LineFeatures) =>
    x.family !== "" && y.tokens.slice(0, 2).some((t) => sameWord(x.family, t));
  const family = leads(a, b) || leads(b, a) ? 1 : 0;
  return 0.55 * words + 0.3 * sizes + 0.15 * family;
}
