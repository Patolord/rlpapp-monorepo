/**
 * What an outside agent (Grok or another, through the company's API) sends to a takeoff: the
 * scale of the pages, the rooms, the marks of each budget line and its questions. Everything goes
 * into the same project file the editor opens, as suggestions a person reviews there. The agent
 * sends where things are on the drawing, never a length: the app measures from the page's scale.
 * It never sends a price either: a line takes the company catalog's, or stays without one.
 */
import { rankCatalog } from "./catalogMatch";
import { kindForUnit, normalizeDiscipline, unitKey, withAirTerminalLabor } from "./catalogRules";
import { dist, type Pt } from "./geom";
import { pageScale } from "./quantities";
import { foldName } from "./text";
import {
  type AgentQuestion,
  DEFAULT_GROUP,
  DISCIPLINE_SUGGESTIONS,
  type Drawing,
  ITEM_COLORS,
  type Item,
  type Location,
  locationByName,
  type Measurement,
  newId,
  type PageMeta,
  type Project,
  pruneLocations,
  ZONE_COLORS,
} from "./types";
import { type Kind, metricScale, type PageScale, ratioLabel } from "./units";

/** A point as [x, y], in page points from the top-left corner of the page. */
export type SubmittedPoint = readonly number[];

export interface SubmittedScale {
  /** Id or file name of the drawing. */
  drawing: string;
  /** From 1. */
  page: number;
  /** N of a 1:N scale. */
  ratio?: number;
  /** Two points and the written distance between them, in metres. */
  calibrate?: { a: SubmittedPoint; b: SubmittedPoint; meters: number };
}

export interface SubmittedRoom {
  name: string;
  drawing: string;
  page: number;
  outline: readonly SubmittedPoint[];
}

export interface SubmittedMark {
  drawing: string;
  page: number;
  /** Count lines: one piece per point. Linear: one run. Area: one outline. */
  points: readonly SubmittedPoint[];
  /** Name of the room or floor; created when the takeoff does not have it. */
  room?: string;
  /** Identical floors or apartments drawn once. */
  repeat?: number;
  /** Linear lines: metres of rise or drop, added to the drawn length. */
  verticalMeters?: number;
  label?: string;
}

export interface SubmittedLine {
  /** Id of the material in the company catalog. */
  materialId?: string;
  /** Exact catalog name or SKU, or a descriptive name when the catalog does not have it. */
  name?: string;
  /** Unit of a line the catalog does not have ("pç", "m", "m²", "kg"...). */
  unit?: string;
  group?: string;
  /** Budget tab. */
  discipline?: string;
  marks?: readonly SubmittedMark[];
  /** Quantity with no place on the drawing (from a table); replaces the one sent before. */
  quantity?: number;
}

export interface SubmittedQuestion {
  text: string;
  assumption?: string;
  /** Name of the budget line it is about. */
  line?: string;
}

export interface AgentSubmission {
  scales?: readonly SubmittedScale[];
  rooms?: readonly SubmittedRoom[];
  lines?: readonly SubmittedLine[];
  questions?: readonly SubmittedQuestion[];
  /** Take back the unreviewed marks of the lines sent before adding these. */
  replacePending?: boolean;
}

/** A company material, with the prices a new line takes. */
export interface CatalogMaterial {
  id: string;
  sku?: string;
  name: string;
  group: string;
  unit: string;
  materialPrice: number;
  laborPrice: number;
  priceDate?: number;
  system?: string;
}

export interface SubmittedLineResult {
  itemId: string;
  name: string;
  discipline: string;
  created: boolean;
  fromCatalog: boolean;
  added: number;
  /** Marks already there (same line, same place), not added again. */
  skipped: number;
  /** Unreviewed marks taken back first (`replacePending`). */
  replaced: number;
  /** The line was the agent's and was left with nothing on it, so it is gone. */
  removed: boolean;
  /** Lines the catalog does not have: materials that look like it. */
  similar: { id: string; name: string; unit: string }[];
}

export interface SubmissionResult {
  project: Project;
  lines: SubmittedLineResult[];
}

/** Everything wrong with a submission, in Portuguese; nothing of it was applied. */
export class SubmissionError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(problems.join("\n"));
    this.name = "SubmissionError";
    this.problems = problems;
  }
}

/** Marks closer than this (page points) are the same mark sent twice. */
const SAME_PLACE_PT = 1;
const SAME_PIECE_PT = 3;
/** Largest page the PDF format allows, in points. */
const MAX_PAGE_PT = 14_400;
const MAX_REPEAT = 500;
const MAX_VERTICAL_M = 1000;
const MAX_QUANTITY = 1_000_000;
const MAX_QUESTIONS = 200;
/** A new scale this close to the page's is the same one, read again. */
const SAME_SCALE = 0.01;
const MAX_PROBLEMS = 30;

const clean = (s: string | undefined, max: number): string => (s ?? "").trim().slice(0, max);

const near = (a: readonly Pt[], b: readonly Pt[], tol: number): boolean =>
  a.length === b.length && a.every((p, i) => dist(p, b[i]) <= tol);

/** The tab as the takeoff, or RLP's usual list, already spells it. */
function disciplineSpelling(project: Project, asked: string): string {
  const known = [
    project.system,
    ...project.items.map((i) => i.system ?? ""),
    ...Object.keys(project.disciplines),
    ...DISCIPLINE_SUGGESTIONS,
  ];
  const key = foldName(asked);
  const spelt = known.map((d) => d.trim()).filter(Boolean);
  return (
    spelt.find((d) => foldName(d) === key) ??
    // "TAE" is the tab "TAE (Tomada de Ar Externo)"
    spelt.find((d) => foldName(d).startsWith(`${key} (`)) ??
    asked
  );
}

function findMaterial(
  catalog: readonly CatalogMaterial[],
  line: SubmittedLine,
): CatalogMaterial | undefined {
  const id = line.materialId?.trim();
  if (id) return catalog.find((m) => m.id === id);
  const key = foldName(clean(line.name, 300));
  if (!key) return undefined;
  return (
    catalog.find((m) => foldName(m.name) === key) ??
    catalog.find((m) => m.sku !== undefined && foldName(m.sku) === key)
  );
}

/** Applies a submission, or throws a `SubmissionError` listing all that is wrong with it. */
export function applySubmission(
  start: Project,
  submission: AgentSubmission,
  catalog: readonly CatalogMaterial[],
  now: number,
): SubmissionResult {
  let project = start;
  const problems: string[] = [];
  const fail = (where: string, what: string) => {
    problems.push(`${where}: ${what}`);
  };

  const drawingFor = (ref: string, page: number, where: string): Drawing | null => {
    const byId = project.drawings.find((d) => d.id === ref);
    const byName = project.drawings.filter((d) => foldName(d.name) === foldName(ref.trim()));
    if (!byId && byName.length > 1) {
      fail(where, `há ${byName.length} plantas chamadas "${ref}"; use o id da planta.`);
      return null;
    }
    const drawing = byId ?? byName[0];
    if (!drawing) {
      const names = project.drawings.map((d) => `"${d.name}"`).join(", ");
      fail(where, `a planta "${ref}" não está no levantamento. Plantas: ${names || "nenhuma"}.`);
      return null;
    }
    const pages = drawing.pages.length;
    if (!Number.isInteger(page) || page < 1 || (pages > 0 && page > pages)) {
      fail(where, `a página ${page} não existe em "${drawing.name}" (páginas de 1 a ${pages}).`);
      return null;
    }
    return drawing;
  };

  const pointsOf = (raw: readonly SubmittedPoint[], min: number, where: string): Pt[] | null => {
    const bad = raw.some(
      (p) => p.length !== 2 || p.some((n) => !Number.isFinite(n) || n < 0 || n > MAX_PAGE_PT),
    );
    if (bad) {
      fail(where, "cada ponto é [x, y] em pontos da página, a partir do canto superior esquerdo.");
      return null;
    }
    if (raw.length < min) {
      fail(where, `são necessários pelo menos ${min} ponto(s).`);
      return null;
    }
    return raw.map(([x, y]) => ({ x, y }));
  };

  // scales
  for (const [i, s] of (submission.scales ?? []).entries()) {
    const where = `Escala ${i + 1}`;
    const drawing = drawingFor(s.drawing, s.page, where);
    if (!drawing) continue;
    let scale: PageScale | null = null;
    if (project.unit !== "m") {
      fail(where, "este levantamento não está em metros; ajuste a escala no Takeoff Web.");
      continue;
    }
    if ((s.ratio === undefined) === (s.calibrate === undefined)) {
      fail(where, "informe ratio (o N de 1:N) ou calibrate, um dos dois.");
      continue;
    }
    if (s.ratio !== undefined) {
      if (!(s.ratio >= 1 && s.ratio <= 5000)) {
        fail(where, "ratio vai de 1 a 5000.");
        continue;
      }
      scale = metricScale(s.ratio);
    } else if (s.calibrate) {
      const pts = pointsOf([s.calibrate.a, s.calibrate.b], 2, where);
      if (!pts) continue;
      const span = dist(pts[0], pts[1]);
      if (span < 2 || !Number.isFinite(s.calibrate.meters) || s.calibrate.meters <= 0) {
        fail(where, "calibrate pede dois pontos afastados e a distância em metros.");
        continue;
      }
      const pointsPerUnit = span / s.calibrate.meters;
      scale = { pointsPerUnit, unit: "m", label: ratioLabel(pointsPerUnit, "m") };
    }
    if (!scale) continue;
    const page = s.page - 1;
    const before = pageScale(project, drawing.id, page);
    if (before) {
      if (Math.abs(before.pointsPerUnit / scale.pointsPerUnit - 1) <= SAME_SCALE) continue;
      const reviewed = project.measurements.some(
        (m) => m.drawingId === drawing.id && m.page === page && m.ai !== "suggested",
      );
      if (reviewed) {
        fail(
          where,
          `"${drawing.name}", página ${s.page}, já está em ${before.label} e tem marcações revisadas; a escala só muda no Takeoff Web.`,
        );
        continue;
      }
    }
    const set = scale;
    project = {
      ...project,
      drawings: project.drawings.map((d) => {
        if (d.id !== drawing.id) return d;
        const pages: PageMeta[] = Array.from(
          { length: Math.max(d.pages.length, s.page) },
          (_, n) => (n === page ? { ...d.pages[n], scale: set } : (d.pages[n] ?? { scale: null })),
        );
        return { ...d, pages };
      }),
    };
  }

  const roomNamed = (name: string): Location => {
    const found = locationByName(project, name);
    if (found) return found;
    const location: Location = {
      id: newId(),
      name,
      color: ZONE_COLORS[project.locations.length % ZONE_COLORS.length],
      byName: true,
    };
    project = { ...project, locations: [...project.locations, location] };
    return location;
  };

  // rooms
  for (const [i, r] of (submission.rooms ?? []).entries()) {
    const name = clean(r.name, 120);
    const where = `Ambiente ${name ? `"${name}"` : i + 1}`;
    if (!name) fail(where, "falta o nome.");
    const drawing = drawingFor(r.drawing, r.page, where);
    const points = pointsOf(r.outline, 3, where);
    if (!name || !drawing || !points) continue;
    const location = roomNamed(name);
    const page = r.page - 1;
    const drawn = project.zones.some(
      (z) =>
        z.locationId === location.id &&
        z.drawingId === drawing.id &&
        z.page === page &&
        near(z.points, points, SAME_PLACE_PT),
    );
    if (drawn) continue;
    project = {
      ...project,
      zones: [
        ...project.zones,
        {
          id: newId(),
          locationId: location.id,
          drawingId: drawing.id,
          page,
          points,
          ai: "suggested",
        },
      ],
    };
  }

  // lines
  const results: SubmittedLineResult[] = [];
  const cleared = new Set<string>();
  for (const [i, line] of (submission.lines ?? []).entries()) {
    const asked = clean(line.name, 300);
    const where = `Linha ${i + 1}${asked ? ` ("${asked}")` : ""}`;
    const material = findMaterial(catalog, line);
    if (line.materialId?.trim() && !material) {
      fail(where, `o material ${line.materialId} não está ativo no catálogo da empresa.`);
      continue;
    }
    if (!material && !asked) {
      fail(where, "informe materialId ou name.");
      continue;
    }
    const name = material?.name ?? asked;
    const unit = clean(material?.unit ?? line.unit, 12);
    const askedTab = clean(line.discipline, 80);
    const tab = askedTab
      ? disciplineSpelling(project, askedTab)
      : (normalizeDiscipline(material?.system) ?? project.system.trim());
    const sameTab = (it: Item) =>
      foldName((it.system ?? "").trim() || project.system.trim()) === foldName(tab);
    const existing = project.items.find(
      (it) =>
        !it.derived &&
        sameTab(it) &&
        (material && it.catalogId
          ? it.catalogId === material.id
          : foldName(it.name) === foldName(name)),
    );
    if (!tab) {
      fail(where, `informe discipline, a aba do orçamento (${DISCIPLINE_SUGGESTIONS.join(", ")}).`);
      continue;
    }
    if (!unit && !existing) {
      fail(where, "não está no catálogo; informe unit (pç, m, m²...) para criar a linha.");
      continue;
    }

    let item = existing;
    if (!item) {
      const kind = kindForUnit(unit);
      const priced = material ? withAirTerminalLabor(material) : undefined;
      item = {
        id: newId(),
        name,
        kind,
        color: ITEM_COLORS[project.items.length % ITEM_COLORS.length],
        group: clean(line.group, 80) || material?.group || DEFAULT_GROUP,
        materialPrice: priced?.materialPrice ?? 0,
        laborPrice: priced?.laborPrice ?? 0,
        wastePct: 0,
        system: tab,
        byAgent: true,
        // a count line is in pieces unless it says otherwise (kg, cj...)
        ...(kind === "count" && unitKey(unit) !== "pc" ? { unit } : {}),
        ...(priced
          ? {
              catalogId: priced.id,
              priceSource: "catalog" as const,
              ...(priced.materialPrice > 0 && priced.priceDate
                ? { priceDate: priced.priceDate }
                : {}),
            }
          : {}),
      };
      project = { ...project, items: [...project.items, item] };
    }
    const itemId = item.id;
    const kind: Kind = item.kind;

    let replaced = 0;
    if (submission.replacePending && !cleared.has(itemId)) {
      // a kit's marks are reviewed as one, so they are not taken back one line at a time
      const kept = project.measurements.filter(
        (m) => m.itemId !== itemId || m.ai !== "suggested" || m.linkId,
      );
      replaced = project.measurements.length - kept.length;
      if (replaced > 0) project = { ...project, measurements: kept };
    }
    cleared.add(itemId);

    const added: Measurement[] = [];
    let skipped = 0;
    for (const [n, mark] of (line.marks ?? []).entries()) {
      const at = `${where}, marcação ${n + 1}`;
      const drawing = drawingFor(mark.drawing, mark.page, at);
      const vertical = mark.verticalMeters ?? 0;
      const drop = kind === "linear" && vertical > 0;
      const min = kind === "area" ? 3 : kind === "linear" && !drop ? 2 : 1;
      const points = pointsOf(mark.points, min, at);
      const repeat = mark.repeat ?? 1;
      if (!Number.isInteger(repeat) || repeat < 1 || repeat > MAX_REPEAT) {
        fail(at, `repeat é um número inteiro de 1 a ${MAX_REPEAT}.`);
        continue;
      }
      if (vertical !== 0 && kind !== "linear") {
        fail(at, "verticalMeters só vale para linhas em metros.");
        continue;
      }
      if (!(vertical >= 0 && vertical <= MAX_VERTICAL_M)) {
        fail(at, `verticalMeters vai de 0 a ${MAX_VERTICAL_M}.`);
        continue;
      }
      if (!drawing || !points) continue;
      const page = mark.page - 1;
      const room = clean(mark.room, 120);
      const location = room ? roomNamed(room) : null;
      const label = clean(mark.label, 120);
      const tolerance = kind === "count" ? SAME_PIECE_PT : SAME_PLACE_PT;
      for (const shape of kind === "count" ? points.map((p) => [p]) : [points]) {
        const there = [...project.measurements, ...added].some(
          (m) =>
            m.itemId === itemId &&
            m.drawingId === drawing.id &&
            m.page === page &&
            near(m.points, shape, tolerance),
        );
        if (there) {
          skipped++;
          continue;
        }
        added.push({
          id: newId(),
          itemId,
          drawingId: drawing.id,
          page,
          points: shape,
          ...(label ? { label } : {}),
          ...(repeat > 1 ? { repeat } : {}),
          ...(drop ? { vertical } : {}),
          ...(location ? { locationId: location.id } : {}),
          ai: "suggested",
        });
      }
    }
    if (added.length > 0) {
      project = { ...project, measurements: [...project.measurements, ...added] };
    }

    if (line.quantity !== undefined) {
      const quantity = line.quantity;
      if (!(quantity >= 0 && quantity <= MAX_QUANTITY)) {
        fail(where, `quantity vai de 0 a ${MAX_QUANTITY}.`);
      } else if (!item.byAgent) {
        fail(where, "esta linha foi criada por uma pessoa; envie marcações, não quantity.");
      } else {
        project = {
          ...project,
          items: project.items.map((it) => {
            if (it.id !== itemId) return it;
            const { manualQty: _old, ...rest } = it;
            return quantity > 0 ? { ...rest, manualQty: quantity } : rest;
          }),
        };
      }
    }

    const after = project.items.find((it) => it.id === itemId);
    const empty =
      submission.replacePending === true &&
      after?.byAgent === true &&
      !after.manualQty &&
      !project.measurements.some((m) => m.itemId === itemId);
    if (empty) project = { ...project, items: project.items.filter((it) => it.id !== itemId) };

    results.push({
      itemId,
      name: item.name,
      discipline: tab,
      created: !existing && !empty,
      fromCatalog: item.catalogId !== undefined,
      added: added.length,
      skipped,
      replaced,
      removed: empty,
      similar: item.catalogId
        ? []
        : rankCatalog(catalog, item.name, 3).map(({ entry }) => ({
            id: entry.id,
            name: entry.name,
            unit: entry.unit,
          })),
    });
  }

  // questions
  const questions: AgentQuestion[] = [...(project.agentQuestions ?? [])];
  for (const [i, q] of (submission.questions ?? []).entries()) {
    const text = clean(q.text, 1000);
    const where = `Pergunta ${i + 1}`;
    if (!text) {
      fail(where, "falta o texto.");
      continue;
    }
    if (questions.some((x) => foldName(x.text) === foldName(text))) continue;
    const about = clean(q.line, 300);
    const item = about
      ? project.items.find((it) => foldName(it.name) === foldName(about))
      : undefined;
    if (about && !item) {
      fail(where, `a linha "${about}" não está no orçamento.`);
      continue;
    }
    if (questions.length >= MAX_QUESTIONS) {
      fail(where, `o levantamento já tem ${MAX_QUESTIONS} perguntas.`);
      break;
    }
    const assumption = clean(q.assumption, 1000);
    questions.push({
      id: newId(),
      text,
      ...(assumption ? { assumption } : {}),
      ...(item ? { itemId: item.id } : {}),
      askedAt: now,
    });
  }
  if (questions.length > 0) project = { ...project, agentQuestions: questions };

  if (problems.length > 0) {
    const more = problems.length - MAX_PROBLEMS;
    throw new SubmissionError(
      more > 0 ? [...problems.slice(0, MAX_PROBLEMS), `e mais ${more}.`] : problems,
    );
  }
  return { project: submission.replacePending ? pruneLocations(project) : project, lines: results };
}
