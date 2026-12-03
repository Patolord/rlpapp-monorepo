/**
 * The marking of a pass as units of work. One conversation marking every discipline and every
 * room of a real job fills its context, and when it does not get done the whole marking runs
 * again. So the marking is a queue of units, each its own conversation with a clean context:
 *
 * - one unit per discipline of the budget, with the inventory entries tied to a line of that
 *   discipline (the line's own, else the takeoff's: the tab the line is budgeted under);
 * - "Kits", with the entries quantified by a kit. A kit's lines, and so its disciplines, only
 *   exist once a run of it is marked (and a run can be budgeted under another discipline than
 *   its lines'), so before the marking a kit has no discipline the takeoff can tell; grouping
 *   by one that appears when the first run lands would move the entry between units mid-marking;
 * - "Sem disciplina", with what is tied to nothing that has one: a line on no discipline, a line
 *   that no longer exists, an entry with neither line, kit nor note.
 *
 * Entries that are only a note (left out of the marking on purpose) are in no unit, and a unit
 * whose entries ask for no marking at all (every one explained by a note, or typed by hand) is
 * not listed: there is nothing to mark in it.
 *
 * Nothing is stored: the units are derived from the takeoff every time, as the phase is, so an
 * inventory that changes during the marking changes the units with it. What is still missing is
 * `inventoryGaps` (scope.ts) and only that, asked of each unit's entries: entries quantified
 * together (by the same line, or the same kit) are always in the same unit, so the gaps of the
 * units are the gaps of the whole inventory, split. Pure.
 */
import type {
  TakeoffPassMarking,
  TakeoffPassUnit,
  TakeoffPassUnitProgress,
} from "@rlpapp/shared/takeoff/agentPass";
import { compareSystems } from "../budgetOrder";
import { foldName } from "../text";
import type { AiInventoryEntry, Project } from "../types";
import type { CoverageGap } from "./coverage";
import { inventoryGaps } from "./scope";

/** One unit of the marking, as the takeoff shows it now. */
export interface MarkingUnit extends TakeoffPassUnitProgress {
  kind: "discipline" | "kits" | "none";
  /** No gap of the inventory is left in it. */
  done: boolean;
  /** What its entries still lack on the takeoff. */
  gaps: CoverageGap[];
  /** Its entries that ask for a marking and are not covered yet. */
  open: AiInventoryEntry[];
}

export const KITS_UNIT: TakeoffPassUnit = { id: "kits", label: "Kits" };
export const NO_DISCIPLINE_UNIT: TakeoffPassUnit = { id: "none", label: "Sem disciplina" };

/** Longest discipline name kept in a unit's id: the backend keeps ids short. */
const ID_NAME_MAX = 60;

/**
 * The unit of a discipline. The id folds case and accents, as the budget's tabs do, so a name
 * retyped with another spelling is still the same unit and keeps the runs it used.
 */
export function disciplineUnit(name: string): TakeoffPassUnit {
  const label = name.trim();
  return { id: `d:${foldName(label).slice(0, ID_NAME_MAX)}`, label };
}

/** Entries quantified together: the same line, the same kit, or an entry tied to nothing. */
interface Group {
  kind: MarkingUnit["kind"];
  unit: TakeoffPassUnit;
  entries: AiInventoryEntry[];
}

/** Where each entry goes; the precedence (line, then kit, then nothing) is `inventoryGaps`'s. */
function groupsOf(project: Project): Group[] {
  const items = new Map(project.items.map((item) => [item.id, item]));
  const groups = new Map<string, Group>();
  const put = (key: string, kind: Group["kind"], unit: TakeoffPassUnit, e: AiInventoryEntry) => {
    const group = groups.get(key) ?? { kind, unit, entries: [] };
    group.entries.push(e);
    groups.set(key, group);
  };
  for (const entry of project.aiWorkflow?.inventory ?? []) {
    if (entry.itemId) {
      const item = items.get(entry.itemId);
      const discipline = item ? item.system?.trim() || project.system.trim() : "";
      if (discipline) put(`item:${entry.itemId}`, "discipline", disciplineUnit(discipline), entry);
      else put(`item:${entry.itemId}`, "none", NO_DISCIPLINE_UNIT, entry);
    } else if (entry.kitId) {
      put(`kit:${entry.kitId}`, "kits", KITS_UNIT, entry);
    } else if (!entry.note?.trim()) {
      put(`entry:${entry.id}`, "none", NO_DISCIPLINE_UNIT, entry);
    }
  }
  return [...groups.values()];
}

const KIND_ORDER: Record<MarkingUnit["kind"], number> = { discipline: 0, kits: 1, none: 2 };

/**
 * The units of the marking in the order they run: the disciplines as the budget orders its tabs,
 * then the kits, then what has no discipline. Empty when nothing in the inventory asks for a
 * marking (no pass, an inventory of notes).
 */
export function markingUnits(project: Project): MarkingUnit[] {
  // the same takeoff with nothing marked: what a group asks for at all
  const bare: Project = { ...project, measurements: [] };
  const units = new Map<string, MarkingUnit>();
  for (const group of groupsOf(project)) {
    const gaps = inventoryGaps(project, group.entries);
    const open = gaps.length > 0;
    // covered from the start and with nothing ever to draw (a note, a quantity typed by hand)
    if (!open && inventoryGaps(bare, group.entries).length === 0) continue;
    const unit = units.get(group.unit.id) ?? {
      ...group.unit,
      kind: group.kind,
      entries: 0,
      covered: 0,
      done: true,
      gaps: [],
      open: [],
    };
    unit.entries += group.entries.length;
    if (open) {
      unit.done = false;
      unit.gaps.push(...gaps);
      unit.open.push(...group.entries);
    } else {
      unit.covered += group.entries.length;
    }
    units.set(unit.id, unit);
  }
  return [...units.values()].sort(
    (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || compareSystems(a.label, b.label),
  );
}

/** The units as the pass reports them with the state of the takeoff; undefined with none. */
export function markingState(units: readonly MarkingUnit[]): TakeoffPassMarking | undefined {
  if (units.length === 0) return undefined;
  const next = units.find((u) => !u.done);
  return {
    ...(next ? { unit: { id: next.id, label: next.label } } : {}),
    remaining: units.filter((u) => !u.done).length,
    units: units.map(({ id, label, entries, covered }) => ({ id, label, entries, covered })),
  };
}

/** One unit as the panel shows it under the phases of the pass. */
export interface MarkingUnitStep {
  id: string;
  label: string;
  /**
   * done: no gap left. progress: the unit the marking is on (the first not done), or one that
   * already has entries covered. pending: not started.
   */
  status: "done" | "progress" | "pending";
  entries: number;
  covered: number;
  /** The unit in a line of text (pt-BR): "Exaustão ✓", "Infra AC 2/4", "Equipamentos". */
  text: string;
  /** The same, spelled out, for a tooltip. */
  detail: string;
}

/** The units as the line of progress the panel shows, in the order they run. */
export function markingProgress(units: readonly MarkingUnit[]): MarkingUnitStep[] {
  const current = units.find((u) => !u.done)?.id;
  return units.map(({ id, label, entries, covered, done }) => {
    const status = done ? "done" : id === current || covered > 0 ? "progress" : "pending";
    const of = `${covered} de ${entries} ${entries === 1 ? "entrada" : "entradas"} do inventário`;
    return {
      id,
      label,
      status,
      entries,
      covered,
      text:
        status === "done"
          ? `${label} ✓`
          : status === "progress"
            ? `${label} ${covered}/${entries}`
            : label,
      detail:
        status === "done"
          ? `${label}: marcação concluída (${of})`
          : status === "progress"
            ? `${label}: em marcação (${of})`
            : `${label}: marcação não iniciada (${of})`,
    };
  });
}

/** Entries listed in a unit's kickoff before the rest is summed up. */
const KICKOFF_ENTRIES = 60;

/**
 * What the conversation of one unit is told when it opens (pt-BR, as the rest of the kickoff):
 * which unit it is, that the others are not its work, and the unit's entries still open, each
 * with the line or kit that quantifies it. `unit` is what the driver decided; its entries are
 * read off the takeoff as it stands.
 */
export function unitKickoff(project: Project, unit: TakeoffPassUnit): string {
  const units = markingUnits(project);
  const own = units.find((u) => u.id === unit.id);
  const others = units.filter((u) => u.id !== unit.id && !u.done).map((u) => u.label);
  const what =
    own?.kind === "kits"
      ? "as entradas do inventário quantificadas por kit"
      : own?.kind === "none"
        ? "as entradas do inventário sem linha, ou em linha sem disciplina"
        : `a disciplina ${unit.label}`;
  const lines = [
    `Unidade de marcação desta conversa: ${unit.label} (${what}). Marque só o que é desta unidade. As outras unidades têm cada uma a sua própria conversa${others.length > 0 ? ` (ainda em aberto: ${others.join(", ")})` : ""}: não marque, mova nem remova nada delas.`,
  ];
  if (own && own.open.length > 0) {
    const items = new Map(project.items.map((item) => [item.id, item]));
    const listed = own.open.slice(0, KICKOFF_ENTRIES).map((e) => {
      const item = e.itemId ? items.get(e.itemId) : undefined;
      const tie = item
        ? `linha "${item.name}" (item_id ${item.id})`
        : e.itemId
          ? `linha que não existe mais (item_id ${e.itemId})`
          : e.kitId
            ? `kit ${e.kitId}`
            : "sem linha nem kit";
      const quantity = e.quantity !== undefined ? `, quantidade ${e.quantity}` : "";
      return `- "${e.source}" (entrada ${e.id}): ${tie}${quantity}`;
    });
    const rest = own.open.length - listed.length;
    lines.push(
      `Entradas do inventário desta unidade ainda em aberto (${own.open.length} de ${own.entries}):\n${listed.join("\n")}${rest > 0 ? `\n- e mais ${rest}` : ""}`,
    );
  }
  return lines.join("\n\n");
}
