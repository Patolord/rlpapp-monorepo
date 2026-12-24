import type { QueryCtx } from "../../_generated/server";
import { listTakeoffCatalog } from "./takeoffCatalog";
import { listPublishedTakeoffKits } from "./takeoffKits";
import { listPublishedTakeoffSettings } from "./takeoffSettings";

/** Everything of the takeoff catalog but the time it was read. */
export async function takeoffCatalogContent(ctx: QueryCtx, now: number) {
  return {
    items: await listTakeoffCatalog(ctx, now),
    kits: await listPublishedTakeoffKits(ctx),
    ...(await listPublishedTakeoffSettings(ctx)),
  };
}

/** Changes whenever anything in the content does. */
export async function takeoffCatalogVersion(
  content: Awaited<ReturnType<typeof takeoffCatalogContent>>
): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(content));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
