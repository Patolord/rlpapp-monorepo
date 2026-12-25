/** Rules of the material catalog a takeoff is priced from: units, labour of air terminals, tabs. */
import { foldName } from "./text";
import type { Kind } from "./units";

/** Spellings of the same budget unit, folded (see unitKey). */
const UNIT_SYNONYMS: Record<string, string> = {
  un: "pc",
  und: "pc",
  unid: "pc",
  unidade: "pc",
  unidades: "pc",
  peca: "pc",
  pecas: "pc",
  metro: "m",
  metros: "m",
  mt: "m",
  ml: "m",
  conjunto: "cj",
  conjuntos: "cj",
  quilograma: "kg",
  quilogramas: "kg",
  litro: "l",
  litros: "l",
};

/**
 * Comparison key of a unit: folded, without spaces or dots, ² read as 2, synonyms joined
 * ("un"/"pç"/"peça" → "pc", "metro" → "m", "m²"/"m2", "conjunto" → "cj").
 */
export function unitKey(unit: string): string {
  const k = foldName(unit)
    .replace(/²/g, "2")
    .replace(/[^a-z0-9]/g, "");
  return UNIT_SYNONYMS[k] ?? k;
}

/** Installation price RLP charges per air terminal (grille, diffuser, louvre) when nothing else is known. */
export const AIR_TERMINAL_LABOR = 45;

const AIR_TERMINAL_GROUP = /boca|grelha|difusor|venezian/;
const AIR_TERMINAL_NAME = /grelha|difusor|venezian|boca de ar/;

/** Grilles, diffusers and louvres: the "Bocas de Ar" group, or named as one. */
export const isAirTerminal = (e: { name: string; group: string }): boolean =>
  AIR_TERMINAL_GROUP.test(foldName(e.group)) || AIR_TERMINAL_NAME.test(foldName(e.name));

/**
 * An air terminal sold by the piece with no labour price gets the usual installation price
 * (R$ 45 a piece), marked `laborSource: "default"`, so the budget already carries it. Anything
 * priced, not an air terminal, or priced per metre (a linear diffuser by length) is returned
 * as is.
 */
export function withAirTerminalLabor<
  T extends { name: string; group: string; unit: string; laborPrice: number },
>(e: T): T {
  if (e.laborPrice > 0 || unitKey(e.unit) !== "pc" || !isAirTerminal(e)) return e;
  return { ...e, laborPrice: AIR_TERMINAL_LABOR, laborSource: "default" };
}

export function kindForUnit(unit: string): Kind {
  const u = unit.toLowerCase();
  if (u === "m" || u === "mt" || u === "ml") return "linear";
  if (u === "m²" || u === "m2") return "area";
  return "count";
}

export function unitForKind(kind: Kind, unit = "pç"): string {
  if (kind === "linear") return "m";
  if (kind === "area") return "m²";
  return unit === "cj" || unit === "vb" ? unit : "pç";
}

/** Map the worksheet names found in past budgets onto the canonical discipline names. */
export function normalizeDiscipline(system: string | undefined): string | undefined {
  if (!system) return undefined;
  const s = foldName(system);
  if (/pressuriza/.test(s)) return "Pressurização de Escadas";
  if (/tomada de ar|\btae\b/.test(s)) return "TAE (Tomada de Ar Externo)";
  if (/detec/.test(s)) return "Detecção de Incêndio";
  if (/infra/.test(s)) return "Infra AC";
  if (/\bac\b|ar condicionado|split|vrf|climatiza/.test(s)) return "AC Áreas Comuns";
  if (/exaust|coifa|chapeu|duto/.test(s)) return "Exaustão";
  return system.trim();
}

/**
 * A variant label is short ("Sicflux SONORA 18", "Verin VRC-MSA - Convencional - 12/24VCC");
 * a spec is prose ("cadastro histórico genérico: fabricante, modelo…"), far longer than this.
 */
const MAX_VARIANT_LENGTH = 80;

/**
 * The company app describes a material as "family — variant — spec" ("Exaustor — Sicflux SONORA
 * 18 — motor 220V"). The entry is named "family — variant", so the products of a family can be
 * told apart, searched and budgeted; the spec stays in the description. The variant comes from
 * the payload when it carries one, else from the description, where a segment of prose length is
 * a spec, not a variant.
 */
export function productName(
  family: string,
  description: string | undefined,
  variant?: string,
): { name: string; variant?: string } {
  const name = family.trim();
  let label = variant?.trim();
  if (!label) {
    const sep = `${name} — `;
    const full = description?.trim() ?? "";
    const segment = full.startsWith(sep) ? full.slice(sep.length).split(" — ")[0].trim() : "";
    if (segment && segment.length <= MAX_VARIANT_LENGTH) label = segment;
  }
  return label ? { name: `${name} — ${label}`, variant: label } : { name };
}
