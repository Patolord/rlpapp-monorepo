import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { isActivePass } from "./takeoffAgentPass";
import { closeReadingRun, pagesOfTakeoffAgentPass } from "./takeoffAgentReading";

/**
 * How the pictures of the reading on the server leave storage. They are
 * client drawings, and three things keep them from outliving their use:
 * - they are deleted as soon as the reading ends (`endTakeoffAgentReading`
 *   schedules `release`), whether it read every page, some or none, and when
 *   the editor says it will not send the pages after all (`skip`);
 * - the pass's workflow schedules `release` when it completes, which is how
 *   every end of a pass goes (done, stuck, stopped, canceled, superseded,
 *   failed): a pass that ends while the pages are still uploading or being
 *   read loses them there;
 * - a cron sweeps the pages that still hold pictures and releases the ones of
 *   a pass that ended, and any older than `PICTURE_TTL_MS` (a pass left
 *   waiting by a closed tab never ends by itself).
 *
 * What is not covered: pictures stored through an upload URL and never
 * registered (the tab died between the upload and `registerPage`) have no row
 * pointing at them, so nothing here finds them.
 */

/** Pages whose pictures one `release` deletes; the rest goes to the next one. */
const RELEASE_PAGES_PER_RUN = 6;
/** No reading takes this long: pictures older than this are deleted whatever the pass says. */
export const PICTURE_TTL_MS = 6 * 60 * 60 * 1000;
const SWEEP_BATCH = 100;

/**
 * Delete the pictures (and the page text) of a pass's pages, a few pages per
 * call, scheduling itself while some are left. Nothing happens while the
 * reading is still using them, unless `force` says the pass was abandoned.
 * A pass that ended with its reading under way has the reading closed here.
 */
export async function releaseTakeoffAgentReading(
  ctx: MutationCtx,
  passId: Id<"takeoffAgentPasses">,
  force: boolean
): Promise<void> {
  const pass = await ctx.db.get("takeoffAgentPasses", passId);
  const reading = pass?.reading;
  const inUse =
    pass !== null &&
    isActivePass(pass) &&
    (reading?.status === "uploading" || reading?.status === "running");
  if (inUse && !force) return;
  const now = Date.now();
  const stored = (await pagesOfTakeoffAgentPass(ctx, passId)).filter((p) => p.stored);
  for (const page of stored.slice(0, RELEASE_PAGES_PER_RUN)) {
    for (const tile of page.tiles) {
      if (await ctx.db.system.get("_storage", tile.storageId)) {
        await ctx.storage.delete(tile.storageId);
      }
    }
    await ctx.db.patch("takeoffAgentPassPages", page._id, {
      tiles: [],
      text: "",
      stored: false,
      updatedAt: now,
    });
  }
  if (stored.length > RELEASE_PAGES_PER_RUN) {
    await ctx.scheduler.runAfter(0, internal.takeoffAgentReading.release, { passId, force });
  }
  if (pass && reading && (reading.status === "uploading" || reading.status === "running")) {
    // the pass ended (or was abandoned) under the reading: nothing reads these pages any more
    const pages = await pagesOfTakeoffAgentPass(ctx, passId);
    const done = pages.filter((p) => p.status === "done").length;
    await ctx.db.patch("takeoffAgentPasses", passId, {
      reading: {
        ...reading,
        status: "failed",
        pages: pages.length,
        done,
        failed: pages.length - done,
        message: reading.message ?? "A passada foi encerrada antes do fim da leitura.",
        endedAt: now,
      },
    });
    await closeReadingRun(ctx, reading.runId, "aborted");
  }
}

/**
 * The cron's sweep: pages that still hold pictures though their pass ended or
 * was deleted, or that are older than any reading lasts. Finding one means the
 * release at the end of the reading and of the pass did not run to the end.
 * Returns how many passes were released.
 */
export async function sweepTakeoffAgentPassPictures(ctx: MutationCtx): Promise<number> {
  const now = Date.now();
  const rows = await ctx.db
    .query("takeoffAgentPassPages")
    .withIndex("by_stored_and_createdAt", (q) => q.eq("stored", true))
    .take(SWEEP_BATCH);
  const release = new Set<Id<"takeoffAgentPasses">>();
  const checked = new Map<Id<"takeoffAgentPasses">, boolean>();
  for (const row of rows) {
    if (release.has(row.passId)) continue;
    let ended = checked.get(row.passId);
    if (ended === undefined) {
      const pass = await ctx.db.get("takeoffAgentPasses", row.passId);
      const status = pass?.reading?.status;
      ended = !pass || !isActivePass(pass) || (status !== "uploading" && status !== "running");
      checked.set(row.passId, ended);
    }
    if (ended || now - row.createdAt > PICTURE_TTL_MS) release.add(row.passId);
  }
  for (const passId of release) {
    await ctx.scheduler.runAfter(0, internal.takeoffAgentReading.release, {
      passId,
      force: true,
    });
  }
  return release.size;
}
