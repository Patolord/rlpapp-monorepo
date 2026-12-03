import { defineEvent, type WorkflowCtx } from "@convex-dev/workflow";
import { v } from "convex/values";
import {
  mergeServerReading,
  SERVER_READING_MAX_ATTEMPTS,
  SERVER_READING_MAX_PAGE_BYTES,
  SERVER_READING_MAX_PAGES,
  SERVER_READING_MAX_TEXT_CHARS,
  SERVER_READING_MAX_TILE_BYTES,
  SERVER_READING_MAX_TILES_PER_PAGE,
  SERVER_READING_PARALLEL_PAGES,
  type ServerReadingMerge,
  type ServerReadingPage,
} from "@rlpapp/shared/takeoff/agentServerReading";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { ruleViolation } from "../../lib/domainErrors";
import { takeoffAgentPageTile } from "../../schema/procurement";
import { bumpMonthlyUsage, getTakeoffAgentSettings } from "./takeoffAgent";
import { isActivePass, ownedTakeoffAgentPass } from "./takeoffAgentPass";

/**
 * The reading phase of a pass run on the server, on the pass's side: the pages
 * the editor uploads (`takeoffAgentPassPages`), the event that hands them to
 * the workflow, how the reading ends and the result the editor fetches. The
 * model calls and their ledger are in takeoffAgentReadingCalls.ts; how the
 * pictures leave storage is in takeoffAgentReadingPictures.ts.
 */

const MAX_DRAWING_KEY = 120;
const MAX_DRAWING_NAME = 200;
const MAX_PAGE_SIDE_PT = 20_000;
const MAX_MESSAGE = 300;
/** A picture is registered right after it is uploaded: an older file is not this upload. */
const MAX_TILE_AGE_MS = 60 * 60 * 1000;
const TILE_CONTENT_TYPES: ReadonlySet<string> = new Set(["image/webp", "image/png"]);
/** Wait between two model calls for the same page, times the attempt. */
const RETRY_BACKOFF_MS = 4000;

/**
 * The editor tells the workflow the pages are registered (`skipped: false`) or
 * that it will read in the browser instead (`skipped: true`).
 */
export const readingPagesEvent = defineEvent({
  name: "readingPages",
  validator: v.object({ skipped: v.boolean() }),
});

/** One picture as the editor registers it, with the proof that it is the file it uploaded. */
export const takeoffAgentPageTileInput = v.object({
  ...takeoffAgentPageTile.fields,
  /** SHA-256 of the picture's bytes, hex. */
  sha256: v.string(),
});

export const registerPageArgsValidator = v.object({
  passId: v.id("takeoffAgentPasses"),
  index: v.number(),
  drawingKey: v.string(),
  drawingName: v.string(),
  page: v.number(),
  width: v.number(),
  height: v.number(),
  tiles: v.array(takeoffAgentPageTileInput),
  text: v.string(),
});

export const registerPageResultValidator = v.union(
  v.object({ ok: v.literal(true) }),
  /** Not kept, and its pictures deleted; `message` says why, in pt-BR. */
  v.object({ ok: v.literal(false), message: v.string() })
);

const regionValidator = v.object({
  x: v.number(),
  y: v.number(),
  w: v.number(),
  h: v.number(),
});
const pageRefFields = {
  drawingKey: v.string(),
  drawingName: v.string(),
  page: v.number(),
};

/** `ServerReadingMerge`: the inventory entries and the note the editor applies. */
export const takeoffAgentReadingResultValidator = v.object({
  entries: v.array(
    v.object({
      source: v.string(),
      quantity: v.optional(v.number()),
      origin: v.object({
        drawingKey: v.string(),
        page: v.number(),
        region: v.optional(regionValidator),
      }),
      alsoOn: v.array(v.number()),
    })
  ),
  dropped: v.number(),
  notes: v.string(),
  read: v.array(v.object(pageRefFields)),
  outOfScope: v.array(v.object({ ...pageRefFields, reason: v.string() })),
  failed: v.array(v.object({ ...pageRefFields, error: v.string() })),
});

/** Whether a pass may ask for the server reading: the agent and the setting are both on. */
export async function takeoffAgentServerReadingEnabled(ctx: QueryCtx): Promise<boolean> {
  const settings = await getTakeoffAgentSettings(ctx);
  return settings.enabled && settings.serverReading === true;
}

/** Every page of a pass, in order. A pass holds at most `SERVER_READING_MAX_PAGES`. */
export async function pagesOfTakeoffAgentPass(
  ctx: QueryCtx,
  passId: Id<"takeoffAgentPasses">
): Promise<Doc<"takeoffAgentPassPages">[]> {
  return await ctx.db
    .query("takeoffAgentPassPages")
    .withIndex("by_passId_and_index", (q) => q.eq("passId", passId))
    .take(SERVER_READING_MAX_PAGES + 1);
}

/** The pass, for its owner, while it waits for the pages of the server reading. */
async function uploadingPass(
  ctx: MutationCtx,
  user: Doc<"users">,
  passId: Id<"takeoffAgentPasses">
): Promise<Doc<"takeoffAgentPasses">> {
  const pass = await ownedTakeoffAgentPass(ctx, user, passId);
  if (!acceptsPages(pass)) {
    throw ruleViolation("Esta passada não espera as páginas da leitura agora.");
  }
  return pass;
}

const acceptsPages = (pass: Doc<"takeoffAgentPasses">): boolean =>
  isActivePass(pass) &&
  pass.expectedEvent === "readingPages" &&
  pass.reading?.status === "uploading";

/** Upload URLs for the pictures of one page. */
export async function takeoffAgentReadingUploadUrls(
  ctx: MutationCtx,
  user: Doc<"users">,
  passId: Id<"takeoffAgentPasses">,
  count: number
): Promise<string[]> {
  await uploadingPass(ctx, user, passId);
  if (!Number.isInteger(count) || count < 1 || count > SERVER_READING_MAX_TILES_PER_PAGE) {
    throw ruleViolation(
      `Uma página leva de 1 a ${SERVER_READING_MAX_TILES_PER_PAGE} imagens na leitura no servidor.`
    );
  }
  const urls: string[] = [];
  for (let i = 0; i < count; i++) urls.push(await ctx.storage.generateUploadUrl());
  return urls;
}

const hexToBase64 = (hex: string): string => {
  let binary = "";
  for (let i = 0; i + 1 < hex.length; i += 2) {
    binary += String.fromCharCode(Number.parseInt(hex.slice(i, i + 2), 16));
  }
  return btoa(binary);
};

/**
 * Whether a stored file is the picture the caller says it uploaded: an image
 * of the size and checksum given, stored a moment ago. A storage id alone
 * proves nothing (ids of other files can be seen elsewhere in the app), and a
 * registered picture is sent to the model and later deleted, so a file the
 * caller cannot describe byte for byte is never registered.
 *
 * The checksum is compared in both encodings a deployment may store it in
 * (hex, as the docs show, or base64).
 */
async function isOwnPicture(
  ctx: MutationCtx,
  tile: { storageId: Id<"_storage">; bytes: number; sha256: string },
  now: number
): Promise<boolean> {
  const meta = await ctx.db.system.get("_storage", tile.storageId);
  const claimed = tile.sha256.trim().toLowerCase();
  if (!meta || !/^[0-9a-f]{64}$/.test(claimed)) return false;
  const stored = meta.sha256;
  return (
    TILE_CONTENT_TYPES.has(meta.contentType ?? "") &&
    meta.size === tile.bytes &&
    meta.size <= SERVER_READING_MAX_TILE_BYTES &&
    now - meta._creationTime <= MAX_TILE_AGE_MS &&
    (stored.toLowerCase() === claimed || stored === hexToBase64(claimed))
  );
}

const finite = (n: number, min: number, max: number): boolean =>
  Number.isFinite(n) && n >= min && n <= max;

/**
 * Register one uploaded page with its pass. Only the pass's owner gets here
 * (`ownedTakeoffAgentPass`), and only with pictures proved to be the ones just
 * uploaded (`isOwnPicture`); anything else is refused with nothing touched.
 *
 * Once the pictures are proved, a page that cannot be kept (the pass stopped
 * waiting for pages, a bound was passed, the page is already there) has its
 * pictures deleted here instead of left in storage with no row pointing at
 * them: the answer is `ok: false`, not a throw, so the deletion stands.
 */
export async function registerTakeoffAgentPassPage(
  ctx: MutationCtx,
  user: Doc<"users">,
  args: {
    passId: Id<"takeoffAgentPasses">;
    index: number;
    drawingKey: string;
    drawingName: string;
    page: number;
    width: number;
    height: number;
    tiles: {
      storageId: Id<"_storage">;
      region: { x: number; y: number; w: number; h: number };
      bytes: number;
      sha256: string;
    }[];
    text: string;
  }
): Promise<{ ok: true } | { ok: false; message: string }> {
  const pass = await ownedTakeoffAgentPass(ctx, user, args.passId);
  const now = Date.now();
  if (args.tiles.length < 1 || args.tiles.length > SERVER_READING_MAX_TILES_PER_PAGE) {
    throw ruleViolation(
      `Uma página leva de 1 a ${SERVER_READING_MAX_TILES_PER_PAGE} imagens na leitura no servidor.`
    );
  }
  if (new Set(args.tiles.map((t) => t.storageId)).size !== args.tiles.length) {
    throw ruleViolation("A mesma imagem foi enviada duas vezes para a página.");
  }
  for (const tile of args.tiles) {
    if (!(await isOwnPicture(ctx, tile, now))) {
      throw ruleViolation("Uma imagem da página não é a que este editor acabou de enviar.");
    }
  }

  const refuse = async (message: string) => {
    for (const tile of args.tiles) await ctx.storage.delete(tile.storageId);
    return { ok: false as const, message };
  };
  if (!acceptsPages(pass)) {
    return await refuse("Esta passada não espera as páginas da leitura agora.");
  }
  const drawingKey = args.drawingKey.trim();
  const sizeOk =
    finite(args.width, 1, MAX_PAGE_SIDE_PT) && finite(args.height, 1, MAX_PAGE_SIDE_PT);
  const regionsOk = args.tiles.every(
    ({ region: r }) =>
      finite(r.x, 0, args.width) &&
      finite(r.y, 0, args.height) &&
      finite(r.w, 1, args.width - r.x + 1) &&
      finite(r.h, 1, args.height - r.y + 1)
  );
  if (
    !drawingKey ||
    drawingKey.length > MAX_DRAWING_KEY ||
    !Number.isInteger(args.page) ||
    args.page < 0 ||
    !Number.isInteger(args.index) ||
    args.index < 0 ||
    args.index >= SERVER_READING_MAX_PAGES ||
    !sizeOk ||
    !regionsOk
  ) {
    return await refuse("A página enviada para a leitura no servidor é inválida.");
  }
  if (args.tiles.reduce((sum, t) => sum + t.bytes, 0) > SERVER_READING_MAX_PAGE_BYTES) {
    return await refuse("As imagens desta página passam do limite da leitura no servidor.");
  }
  const registered = await pagesOfTakeoffAgentPass(ctx, args.passId);
  if (registered.length >= SERVER_READING_MAX_PAGES) {
    return await refuse(
      `A leitura no servidor lê até ${SERVER_READING_MAX_PAGES} páginas por passada.`
    );
  }
  if (
    registered.some(
      (p) => p.index === args.index || (p.drawingKey === drawingKey && p.page === args.page)
    )
  ) {
    return await refuse("Esta página já foi enviada para a leitura.");
  }

  await ctx.db.insert("takeoffAgentPassPages", {
    passId: args.passId,
    userId: user._id,
    index: args.index,
    drawingKey,
    drawingName: args.drawingName.trim().slice(0, MAX_DRAWING_NAME) || drawingKey,
    page: args.page,
    width: args.width,
    height: args.height,
    tiles: args.tiles.map(({ storageId, region, bytes }) => ({ storageId, region, bytes })),
    text: args.text.slice(0, SERVER_READING_MAX_TEXT_CHARS),
    status: "pending",
    attempts: 0,
    stored: true,
    createdAt: now,
    updatedAt: now,
  });
  await ctx.db.patch("takeoffAgentPasses", args.passId, { updatedAt: now });
  return { ok: true };
}

/**
 * The editor says every page is registered. Taken once and only while the
 * pass waits for it: accepted, the pass waits for nothing until the pages are
 * read. Returns the workflow the event goes to.
 */
export async function acceptReadingPages(
  ctx: MutationCtx,
  user: Doc<"users">,
  passId: Id<"takeoffAgentPasses">
): Promise<string> {
  const pass = await uploadingPass(ctx, user, passId);
  const pages = await pagesOfTakeoffAgentPass(ctx, passId);
  if (pages.length === 0 || !pass.workflowId) {
    throw ruleViolation("Nenhuma página foi enviada para a leitura no servidor.");
  }
  await ctx.db.patch("takeoffAgentPasses", passId, {
    expectedEvent: undefined,
    reading: { status: "running", pages: pages.length, done: 0, failed: 0 },
    updatedAt: Date.now(),
  });
  return pass.workflowId;
}

/**
 * The editor will not send the pages (over the bounds, an upload failed): the
 * pass goes on to read in the browser, and what was already uploaded is
 * deleted. Taken under the same guard as the pages. Returns the workflow the
 * event goes to.
 */
export async function skipTakeoffAgentReading(
  ctx: MutationCtx,
  user: Doc<"users">,
  passId: Id<"takeoffAgentPasses">,
  reason: string
): Promise<string> {
  const pass = await uploadingPass(ctx, user, passId);
  if (!pass.workflowId) throw ruleViolation("Esta passada já foi encerrada.");
  const now = Date.now();
  const pages = await pagesOfTakeoffAgentPass(ctx, passId);
  await ctx.db.patch("takeoffAgentPasses", passId, {
    expectedEvent: "takeoffState",
    reading: {
      status: "skipped",
      pages: pages.length,
      done: 0,
      failed: 0,
      message: reason.trim().slice(0, MAX_MESSAGE) || "A leitura no servidor não foi usada.",
      endedAt: now,
    },
    updatedAt: now,
  });
  await ctx.scheduler.runAfter(0, internal.takeoffAgentReading.release, { passId });
  return pass.workflowId;
}

/**
 * The reading ended, however it went: the pages still waiting are given up
 * on, the pass says how it ended and waits for the takeoff's state again, and
 * the pictures are deleted. `message` is why it stopped early, when it did.
 */
export async function endTakeoffAgentReading(
  ctx: MutationCtx,
  pass: Doc<"takeoffAgentPasses">,
  message?: string
): Promise<{ done: number; failed: number }> {
  const now = Date.now();
  const pages = await pagesOfTakeoffAgentPass(ctx, pass._id);
  let done = 0;
  for (const page of pages) {
    if (page.status === "done") done++;
    if (page.status !== "pending") continue;
    await ctx.db.patch("takeoffAgentPassPages", page._id, {
      status: "failed",
      error: page.error ?? message ?? "A leitura desta página não terminou.",
      updatedAt: now,
    });
  }
  const failed = pages.length - done;
  const why =
    message ??
    pass.reading?.message ??
    (done === 0 ? "O servidor não conseguiu ler nenhuma página." : undefined);
  await ctx.db.patch("takeoffAgentPasses", pass._id, {
    // a pass that ended meanwhile keeps waiting for nothing
    ...(isActivePass(pass) ? { expectedEvent: "takeoffState" as const } : {}),
    reading: {
      status: done > 0 ? "ready" : "failed",
      pages: pages.length,
      done,
      failed,
      ...(why ? { message: why } : {}),
      ...(pass.reading?.runId ? { runId: pass.reading.runId } : {}),
      endedAt: now,
    },
    updatedAt: now,
  });
  await closeReadingRun(ctx, pass.reading?.runId, done > 0 ? "completed" : "error", why);
  await ctx.scheduler.runAfter(0, internal.takeoffAgentReading.release, { passId: pass._id });
  return { done, failed };
}

/**
 * Close the run the page calls were filed under. A call that never came back
 * (its action died) still holds its reservation against the monthly budgets:
 * it is released here. A run already closed is left as it is.
 */
export async function closeReadingRun(
  ctx: MutationCtx,
  runId: Id<"takeoffAgentRuns"> | undefined,
  status: "completed" | "aborted" | "error",
  errorMessage?: string
): Promise<void> {
  const run = runId ? await ctx.db.get("takeoffAgentRuns", runId) : null;
  if (!run || run.status !== "running") return;
  const now = Date.now();
  await ctx.db.patch("takeoffAgentRuns", run._id, {
    status,
    ...(status !== "completed" && errorMessage
      ? { errorMessage: errorMessage.slice(0, MAX_MESSAGE) }
      : {}),
    inFlightCalls: 0,
    updatedAt: now,
    endedAt: now,
  });
  if (run.inFlightCalls > 0) {
    await bumpMonthlyUsage(ctx, {
      month: run.month,
      userId: run.userId,
      now,
      delta: { inFlightCalls: -run.inFlightCalls },
    });
  }
}

const asSharedPage = (page: Doc<"takeoffAgentPassPages">): ServerReadingPage => ({
  index: page.index,
  drawingKey: page.drawingKey,
  drawingName: page.drawingName,
  page: page.page,
  status: page.status === "done" ? "done" : "failed",
  ...(page.extraction ? { extraction: page.extraction } : {}),
  ...(page.error ? { error: page.error } : {}),
});

/**
 * What the server read, merged into inventory entries and a note
 * (`mergeServerReading`, deterministic: no model in it), for the pass's owner.
 * The merge is computed from the pages each time it is asked for, so nothing
 * of the sheets is stored twice. A page not read yet counts as not read.
 */
export async function getTakeoffAgentReadingResult(
  ctx: QueryCtx,
  user: Doc<"users">,
  passId: Id<"takeoffAgentPasses">
): Promise<ServerReadingMerge> {
  await ownedTakeoffAgentPass(ctx, user, passId);
  const pages = await pagesOfTakeoffAgentPass(ctx, passId);
  return mergeServerReading(pages.map(asSharedPage));
}

/**
 * The server reading as the pass's workflow runs it, before its loop: wait
 * for the editor's pages, read them a few at a time (one action per call to
 * the model, a page getting up to `SERVER_READING_MAX_ATTEMPTS`), then close
 * the reading in one mutation. The editor fetches the merged result from
 * there, applies it and reports the takeoff's state as in any pass.
 *
 * Nothing here fails the pass: a refusal (kill switch, budget) and a failed
 * page are states of the reading, and the pass goes on to read in the browser.
 */
export async function runTakeoffAgentServerReading(
  step: WorkflowCtx,
  passId: Id<"takeoffAgentPasses">
): Promise<void> {
  const report = await step.awaitEvent(readingPagesEvent);
  if (report.skipped) return;
  // the kill switch and the budgets are checked here, before anything is read, and again
  // before each call; refused, no page comes back and the reading is already closed
  const pageIds: Id<"takeoffAgentPassPages">[] = await step.runMutation(
    internal.takeoffAgentReading.begin,
    { passId }
  );
  if (pageIds.length === 0) return;
  const readPage = async (pageId: Id<"takeoffAgentPassPages">): Promise<void> => {
    for (let attempt = 1; attempt <= SERVER_READING_MAX_ATTEMPTS; attempt++) {
      let outcome: "done" | "retry" | "failed";
      try {
        outcome = await step.runAction(
          internal.takeoffAgentReading.readPage,
          { pageId },
          { retry: false }
        );
      } catch {
        // the action died as a whole (out of time or memory): one more attempt, which the
        // page's own count of calls bounds; a page still waiting at the end is given up on
        outcome = "retry";
      }
      if (outcome !== "retry") return;
      if (attempt < SERVER_READING_MAX_ATTEMPTS) await step.sleep(RETRY_BACKOFF_MS * attempt);
    }
  };
  // a few pages at a time: each group ends before the next begins, so one pass never holds
  // more than this many calls to the model at once, whatever the workflow pool allows
  for (let i = 0; i < pageIds.length; i += SERVER_READING_PARALLEL_PAGES) {
    await Promise.all(pageIds.slice(i, i + SERVER_READING_PARALLEL_PAGES).map(readPage));
  }
  await step.runMutation(internal.takeoffAgentReading.finish, { passId });
}
