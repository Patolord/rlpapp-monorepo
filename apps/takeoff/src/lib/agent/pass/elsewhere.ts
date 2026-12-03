/**
 * A pass of this takeoff that another tab or session is driving.
 *
 * The backend keeps one pass under way per takeoff and user, and the editor that drives it is
 * a browser tab: a second tab that started "its" pass would end the first one's on the backend
 * while that tab kept drawing. So a tab that finds a pass it is not driving says so, and does
 * not start a driver on top of one that is being driven now.
 *
 * "Now" is the hard part, since a tab that was closed leaves its pass running for good. The
 * rule: a running pass is held while it showed a sign of life in the last `PASS_ALIVE_MS`
 * (`lastActivityAt`: an event of the pass, or a model call of its phase run, which the backend
 * records as each call starts and ends). After that long with nothing it is taken as abandoned
 * and this tab may go on with it, which is what `openServerPass` does. Two cases are never
 * held: a pass that waits for the plan's approval (nobody is driving it, and whoever approves
 * goes on with it), and a pass this same tab drove before the page was reloaded, remembered in
 * the tab's session storage, so a reload goes on at once as before.
 */
import type { PassApi, ServerPass } from "./serverDriver";

/** How long after its last sign of life a running pass still counts as driven, in ms. */
export const PASS_ALIVE_MS = 5 * 60_000;

export type PassElsewhere =
  /** Driven somewhere else; `until` is when it counts as abandoned if nothing more comes. */
  | { kind: "running"; until: number }
  /** Started somewhere else and waiting for the plan's approval: free to go on with here. */
  | { kind: "awaiting_approval" };

/** Passes this tab drove, kept through a reload of the page. */
export interface DrivenPasses {
  note(passId: string): void;
  has(passId: string): boolean;
}

const STORAGE_KEY = "rlp-takeoff:agent-passes-driven";
const KEPT = 8;

type SessionStore = Pick<Storage, "getItem" | "setItem">;

function tabStorage(): SessionStore | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    // storage blocked by the browser: the tab remembers only until it is reloaded
    return null;
  }
}

/**
 * The passes a tab drove, over the tab's own storage (it survives a reload and is not shared
 * with other tabs). With no storage the list lives in memory only.
 */
export function drivenPasses(storage: () => SessionStore | null = tabStorage): DrivenPasses {
  let ids: string[] | null = null;
  const load = (): string[] => {
    if (ids) return ids;
    ids = [];
    try {
      const saved: unknown = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? "[]");
      if (Array.isArray(saved)) ids = saved.filter((id) => typeof id === "string").slice(-KEPT);
    } catch {
      // unreadable: start over
    }
    return ids;
  };
  return {
    note(passId) {
      const next = [...load().filter((id) => id !== passId), passId].slice(-KEPT);
      ids = next;
      try {
        storage()?.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // full or blocked: memory still has it
      }
    },
    has: (passId) => load().includes(passId),
  };
}

const drivenHere = drivenPasses();

/** This tab is driving, or took up, this pass. */
export const notePassDrivenHere = (passId: string): void => drivenHere.note(passId);

/**
 * What the pass under way for this takeoff is to a tab that is not driving one now: null when
 * there is none, when it is this tab's own, or when it was left running and counts as abandoned.
 */
export function passElsewhere(
  pass: ServerPass | null,
  now: number,
  driven: Pick<DrivenPasses, "has"> = drivenHere,
): PassElsewhere | null {
  if (!pass || driven.has(pass.id)) return null;
  if (pass.status === "awaiting_approval") return { kind: "awaiting_approval" };
  if (pass.status !== "running" || pass.lastActivityAt === undefined) return null;
  const until = pass.lastActivityAt + PASS_ALIVE_MS;
  return now < until ? { kind: "running", until } : null;
}

const ALIVE_MINUTES = Math.round(PASS_ALIVE_MS / 60_000);

/** The line the panel shows for it. */
export function passElsewhereNotice(elsewhere: PassElsewhere): string {
  return elsewhere.kind === "running"
    ? `Uma passada deste takeoff está em andamento em outra aba ou sessão. Se ela ficar ${ALIVE_MINUTES} minutos parada, dá para retomar por aqui.`
    : "Uma passada deste takeoff, iniciada em outra aba ou sessão, aguarda a aprovação do plano.";
}

/** Why a pass was not started here, for the user who asked for one. */
export const PASS_HELD_ELSEWHERE = `Uma passada deste takeoff está em andamento em outra aba ou sessão. Pare a passada por lá, ou aguarde: depois de ${ALIVE_MINUTES} minutos parada ela pode ser retomada aqui.`;

/**
 * Asked of the backend right before a pass starts here: is another tab or session driving one
 * for this takeoff now?
 */
export async function passHeldElsewhere(
  api: Pick<PassApi, "active">,
  takeoffExternalId: string | undefined,
  now: () => number = Date.now,
  driven: Pick<DrivenPasses, "has"> = drivenHere,
): Promise<boolean> {
  if (!takeoffExternalId) return false;
  const pass = await api.active(takeoffExternalId);
  return passElsewhere(pass, now(), driven)?.kind === "running";
}
