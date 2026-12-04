/**
 * What the reading run on the server leaves on the takeoff, as one edit: the inventory entries
 * with where each was read, the pages it read marked as seen in the pass's view log, and, when
 * nothing is left to read, the reading's note, which closes the phase (`passStep` then goes on
 * to the plan with no reading conversation). Pure: the takeoff in, the takeoff out.
 *
 * A page the server could not read is not marked as seen and the note is not saved as the
 * handoff: the reading stays open, the conversation in the browser reads what is left
 * (`get_workflow` lists it from the view log) and is told what was already done
 * (`serverReadingKickoff`).
 */
import type { ServerReadingMerge } from "@rlpapp/shared/takeoff/agentServerReading";
import type { Project } from "../../types";
import type { PageSize } from "../context";
import { cellsIn, coversCells, unionCells, viewedCells, withViewedCells } from "../viewedCells";
import {
  type InventoryChange,
  MAX_HANDOFF_TEXT,
  MAX_INVENTORY_ENTRIES,
  saveHandoff,
  startPass,
  updateInventory,
} from "../workflow";

/** A page that was sent to the server, as the takeoff names it. */
export interface SentPage {
  drawingId: string;
  /** 0-based. */
  page: number;
  size: PageSize;
}

export interface AppliedReading {
  project: Project;
  /** Inventory entries added. */
  entries: number;
  /** Pages now seen whole. */
  read: number;
  /** Pages still to read in the browser. */
  unread: number;
  /** The reading's note was saved: the phase is closed. */
  closed: boolean;
}

const wholePage = (size: PageSize) => cellsIn(size, [{ x: 0, y: 0, w: size.w, h: size.h }]);

const pageKey = (drawingId: string, page: number) => `${drawingId}#${page}`;

/**
 * The takeoff with the server's reading applied. `sent` is every page that went to the server:
 * the reading only closes when those are all the pages the takeoff has and each was read.
 */
export function applyServerReading(
  project: Project,
  result: ServerReadingMerge,
  sent: readonly SentPage[],
  now: number,
): AppliedReading {
  const sizes = new Map(sent.map((p) => [pageKey(p.drawingId, p.page), p.size]));
  const drawings = new Set(project.drawings.map((d) => d.id));
  let next = startPass(project);

  // a drawing removed while the server read is not part of the takeoff any more
  const room = MAX_INVENTORY_ENTRIES - (next.aiWorkflow?.inventory.length ?? 0);
  const fresh = result.entries.filter((e) => drawings.has(e.origin.drawingKey));
  const changes: InventoryChange[] = fresh.slice(0, Math.max(0, room)).map((e) => ({
    source: e.source,
    ...(e.quantity !== undefined ? { quantity: e.quantity } : {}),
    origin: {
      drawingId: e.origin.drawingKey,
      page: e.origin.page,
      ...(e.origin.region ? { region: e.origin.region } : {}),
    },
  }));
  if (changes.length > 0) next = updateInventory(next, changes).project;
  const dropped = result.dropped + (fresh.length - changes.length);

  // read by the server, out of scope or not: seen whole, on top of what the browser saw
  for (const ref of result.read) {
    const size = sizes.get(pageKey(ref.drawingKey, ref.page));
    if (!size || !drawings.has(ref.drawingKey)) continue;
    next = withViewedCells(
      next,
      ref.drawingKey,
      ref.page,
      size,
      unionCells(wholePage(size), viewedCells(next, ref.drawingKey, ref.page, size)),
    );
  }

  const seen = (p: SentPage): boolean => {
    const cells = viewedCells(next, p.drawingId, p.page, p.size);
    return cells !== null && coversCells(cells, wholePage(p.size));
  };
  const known = sent.filter((p) => drawings.has(p.drawingId));
  const unread = known.filter((p) => !seen(p));
  const everyDrawingSent = project.drawings.every((d) => known.some((p) => p.drawingId === d.id));
  const notes = result.notes.trim().slice(0, MAX_HANDOFF_TEXT);
  const closed =
    unread.length === 0 &&
    everyDrawingSent &&
    dropped === 0 &&
    notes.length > 0 &&
    (next.aiWorkflow?.inventory.length ?? 0) > 0;
  if (closed) next = saveHandoff(next, "reading", notes);

  const read = known.length - unread.length;
  next = {
    ...next,
    aiWorkflow: {
      ...(next.aiWorkflow ?? { inventory: [] }),
      serverReading: {
        at: now,
        read,
        unread: unread.map((p) => ({ drawingId: p.drawingId, page: p.page })),
        // what the server noted of the sheets it read, for the conversation that closes the
        // reading: those sheets are seen, so nothing else would carry their legend and scale
        ...(!closed && notes ? { notes } : {}),
      },
    },
  };
  return { project: next, entries: changes.length, read, unread: unread.length, closed };
}

/**
 * The takeoff with the server's reading given up on (it was refused, read nothing or did not
 * end in time): nothing of it is applied, and the pass does not ask for it again.
 */
export function giveUpServerReading(project: Project, now: number): Project {
  const workflow = startPass(project).aiWorkflow ?? { inventory: [] };
  return {
    ...project,
    aiWorkflow: { ...workflow, serverReading: { at: now, read: 0, unread: [] } },
  };
}

/** Pages listed by name in the kickoff; the rest is counted. */
const KICKOFF_PAGES = 12;

/**
 * What the reading conversation is told when the server already read part of the takeoff
 * (pt-BR, as the rest of the kickoff): what is on the takeoff, what is left and the server's
 * notes. Empty when the server read nothing of this pass.
 */
export function serverReadingKickoff(project: Project): string {
  const reading = project.aiWorkflow?.serverReading;
  if (!reading || reading.read === 0) return "";
  const name = (drawingId: string) =>
    project.drawings.find((d) => d.id === drawingId)?.name ?? drawingId;
  const left = reading.unread.map((p) => `${name(p.drawingId)}, página ${p.page + 1}`);
  const more = left.length - KICKOFF_PAGES;
  return [
    `A leitura no servidor já leu ${reading.read} página(s) deste takeoff: o que elas pedem está no inventário (get_workflow) e elas contam como lidas. Não leia essas páginas de novo: confira o inventário, corrija o que estiver errado ou repetido e leia só o que falta.`,
    left.length > 0
      ? `Páginas que o servidor não conseguiu ler:\n- ${left.slice(0, KICKOFF_PAGES).join("\n- ")}${more > 0 ? `\n- e mais ${more}` : ""}`
      : "",
    reading.notes
      ? `Notas do servidor sobre as páginas que leu (leve para a sua nota de write_handoff o que valer):\n"""\n${reading.notes}\n"""`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
