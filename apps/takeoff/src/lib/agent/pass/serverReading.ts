/**
 * The reading phase of a pass run on the server, from the editor's side (the web only, and only
 * with the company's setting on): the editor sends readable pictures of every page once, the
 * backend's workflow reads the pages in parallel with one model call each, and the editor
 * applies the merged result in one edit (serverReadingApply.ts). The pass then goes on as any
 * other: where the reading's exit holds it plans, where something is left the reading
 * conversation in the browser reads the rest.
 *
 * The reading in the browser is the default and what every failure here comes back to: pages
 * over the bounds, an upload that fails, a refusal (the agent turned off, a budget), a server
 * that read nothing. Each ends as `not_used` with the reason, and the pass reads in the browser.
 * Only two things end the pass instead: the user's Stop, and a backend that does not answer.
 *
 * The backend calls and the takeoff are injected, so this is tested with no server.
 */
import type { Drawing, Project } from "../../types";
import type { AgentContext, DrawingDoc } from "../context";
import { ToolError } from "../toolTypes";
import { passStep } from "../workflow";
import { type ReadingApi, ReadingNotSent, uploadReadingPages } from "./pageUpload";
import { type ReadingPage, readingBoundsRefusal, readingPages } from "./readingPages";
import { PassAbortedError, PassServerError, type ServerPass } from "./serverDriver";
import { applyServerReading, giveUpServerReading } from "./serverReadingApply";
import { waitOnPass } from "./watch";

/** What the panel shows while the editor waits. */
export type ReadingProgress =
  | { stage: "uploading"; done: number; total: number }
  | { stage: "reading"; total: number };

export type ServerReadingOutcome =
  /** This pass does not read on the server: nothing was done. */
  | { kind: "not_asked" }
  /** The server's reading is on the takeoff; `closed` when nothing is left to read. */
  | { kind: "applied"; read: number; unread: number; entries: number; closed: boolean }
  /** The server's reading was not used; `reason` says why, for the user (pt-BR). */
  | { kind: "not_used"; reason: string };

/**
 * Whether a pass about to start should ask for the reading on the server: the company turned it
 * on, the reading has not begun on this takeoff (nothing in the inventory, no note), and the
 * server was not already tried for this pass. A reading under way in the browser stays there.
 */
export function wantsServerReading(project: Project, enabled: boolean): boolean {
  if (!enabled || project.drawings.length === 0) return false;
  const workflow = project.aiWorkflow;
  if (workflow?.serverReading || (workflow?.inventory.length ?? 0) > 0) return false;
  const step = passStep(project);
  return step.kind === "phase" && step.phase === "reading";
}

export interface ServerReadingDeps {
  api: ReadingApi;
  passId: string;
  ctx: Pick<AgentContext, "project" | "doc" | "commit">;
  /** The user stopped the pass: the upload and the wait end at once. */
  signal?: AbortSignal;
  /** False once another takeoff was opened: nothing is applied to it. */
  sameTakeoff?: () => boolean;
  onProgress?: (progress: ReadingProgress) => void;
  now?: () => number;
  /** Waits between two reads of the pass, in ms; a test passes a no-op. */
  sleep?: (ms: number) => Promise<void>;
  /** How long the server has to read, in ms; by default it grows with the pages. */
  timeoutMs?: number;
}

const WAIT_BASE_MS = 5 * 60_000;
const WAIT_PER_PAGE_MS = 90_000;
const POLL_MS = 3000;
const NOT_IN_TIME =
  "A leitura no servidor não terminou a tempo. Clique em Continuar passada: o agente lê as plantas neste navegador.";

/** A refusal written as a sentence, as the reason inside the status line. */
const asReason = (message: string): string => {
  const text = message.trim().replace(/[.\s]+$/, "");
  return text ? text.charAt(0).toLowerCase() + text.slice(1) : "sem resposta do servidor";
};

const ended = (reading: ServerPass["reading"]): boolean =>
  reading?.status === "ready" || reading?.status === "failed" || reading?.status === "skipped";

/** The takeoff's drawings opened, or the first one that does not open. */
async function openDrawings(
  ctx: ServerReadingDeps["ctx"],
): Promise<{ opened: { drawing: Drawing; doc: DrawingDoc }[]; unopened: Drawing | null }> {
  const opened: { drawing: Drawing; doc: DrawingDoc }[] = [];
  for (const drawing of ctx.project().drawings) {
    try {
      opened.push({ drawing, doc: await ctx.doc(drawing) });
    } catch (e) {
      if (!(e instanceof ToolError)) throw e;
      return { opened, unopened: drawing };
    }
  }
  return { opened, unopened: null };
}

export async function readOnServer(deps: ServerReadingDeps): Promise<ServerReadingOutcome> {
  const { api, passId, ctx, signal } = deps;
  const now = deps.now ?? Date.now;
  const stopIfAborted = () => {
    if (signal?.aborted || deps.sameTakeoff?.() === false) throw new PassAbortedError("stopped");
  };

  stopIfAborted();
  let pass = await api.get(passId);
  // the backend decides: the setting may have been turned off since the editor last asked
  if (!pass.reading || pass.reading.status === "skipped") return { kind: "not_asked" };

  const { opened, unopened } = await openDrawings(ctx);
  const pages = readingPages(opened);
  stopIfAborted();

  if (pass.reading.status === "uploading") {
    const notSent = async (reason: string): Promise<ServerReadingOutcome> => {
      // told so, the pass deletes what was sent and waits for the takeoff's state as usual
      await api.skip(passId, reason);
      return { kind: "not_used", reason };
    };
    if (unopened) return await notSent(`não foi possível abrir ${unopened.name}`);
    const refusal = readingBoundsRefusal(pages);
    if (refusal) return await notSent(refusal);
    try {
      await uploadReadingPages(api, passId, pages, {
        signal,
        onProgress: (done, total) => deps.onProgress?.({ stage: "uploading", done, total }),
      });
    } catch (e) {
      if (!(e instanceof ReadingNotSent)) throw e;
      return await notSent(asReason(e.message));
    }
    stopIfAborted();
    await api.reportPages(passId);
  }

  if (!ended(pass.reading)) {
    deps.onProgress?.({ stage: "reading", total: pages.length });
    try {
      pass = await waitForReading(deps, pages);
    } catch (e) {
      if (e instanceof ReadingTimedOut) {
        // another takeoff was opened while the server read: it is not the one given up on
        stopIfAborted();
        // the next pass reads in the browser instead of sending the sheets again
        ctx.commit((p) => giveUpServerReading(p, now()));
        throw new PassServerError(NOT_IN_TIME);
      }
      throw e;
    }
  }
  stopIfAborted();

  if (pass.reading?.status !== "ready") {
    ctx.commit((p) => giveUpServerReading(p, now()));
    return {
      kind: "not_used",
      reason: asReason(pass.reading?.message ?? "o servidor não leu nenhuma página"),
    };
  }
  const result = await api.result(passId);
  stopIfAborted();
  const sent = pages.map((p) => ({ drawingId: p.drawing.id, page: p.page, size: p.size }));
  let applied = { entries: 0, read: 0, unread: 0, closed: false };
  ctx.commit((p) => {
    const { project, ...outcome } = applyServerReading(p, result, sent, now());
    applied = outcome;
    return project;
  });
  if (applied.read === 0) {
    return { kind: "not_used", reason: "o servidor não leu nenhuma página deste takeoff" };
  }
  return { kind: "applied", ...applied };
}

class ReadingTimedOut extends Error {}

/** The pass once its reading ended. Throws when the pass ended under it, or nothing came in time. */
async function waitForReading(
  deps: ServerReadingDeps,
  pages: readonly ReadingPage[],
): Promise<ServerPass> {
  const { api, passId, signal } = deps;
  const timeoutMs = deps.timeoutMs ?? WAIT_BASE_MS + pages.length * WAIT_PER_PAGE_MS;
  const settle = (pass: ServerPass): ServerPass | null => {
    if (ended(pass.reading)) return pass;
    if (pass.status === "error") {
      throw new PassServerError(
        `A passada falhou no servidor${pass.errorMessage ? `: ${pass.errorMessage}` : "."}`,
      );
    }
    if (pass.status !== "running") {
      throw new PassServerError("A passada foi encerrada em outro lugar durante a leitura.");
    }
    return null;
  };
  const watch = api.watch;
  if (watch) {
    return await waitOnPass({
      subscribe: (onChange, onError) => watch(passId, onChange, onError),
      read: () => api.get(passId),
      settle,
      timeoutMs,
      signal,
      aborted: () => new PassAbortedError("stopped"),
      timedOut: () => new ReadingTimedOut(),
    });
  }
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  /** One wait between two reads, cut short when the user stops the pass. */
  const pause = () =>
    new Promise<void>((resolve) => {
      const done = () => {
        signal?.removeEventListener("abort", done);
        resolve();
      };
      signal?.addEventListener("abort", done, { once: true });
      sleep(POLL_MS).then(done, done);
    });
  for (let waited = 0; ; waited += POLL_MS) {
    if (signal?.aborted) throw new PassAbortedError("stopped");
    const pass = settle(await api.get(passId));
    if (pass) return pass;
    if (waited >= timeoutMs) throw new ReadingTimedOut();
    await pause();
  }
}
