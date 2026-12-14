import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation } from "./_generated/server";
import {
  type AddressLookupResult,
  geocodeAddress,
} from "./model/engineering/addressGeocoder";
import {
  claimNextAddressLookup,
  requestMissingAddressLookups,
  saveAddressLookup,
} from "./model/engineering/projectLocation";

// Trabalhador da fila de busca de endereços das obras: atende uma obra por
// rodada e a gravação do resultado agenda a rodada seguinte. A fila e o
// intervalo entre as buscas estão em model/engineering/projectLocation.ts.

export const drain = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const next: { projectId: Id<"projects">; address: string } | null =
      await ctx.runMutation(internal.projectGeocoding.claimNext, {});
    if (!next) return null;
    let result: AddressLookupResult;
    try {
      result = await geocodeAddress(next.address);
    } catch {
      result = { status: "failed" };
    }
    await ctx.runMutation(internal.projectGeocoding.saveLookup, { ...next, result });
    return null;
  },
});

export const claimNext = internalMutation({
  args: {},
  returns: v.union(
    v.object({ projectId: v.id("projects"), address: v.string() }),
    v.null()
  ),
  handler: async (ctx) => {
    return await claimNextAddressLookup(ctx);
  },
});

export const saveLookup = internalMutation({
  args: {
    projectId: v.id("projects"),
    address: v.string(),
    result: v.union(
      v.object({
        status: v.literal("found"),
        latitude: v.number(),
        longitude: v.number(),
        approximate: v.boolean(),
      }),
      v.object({ status: v.literal("not_found") }),
      v.object({ status: v.literal("failed") })
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await saveAddressLookup(ctx, args);
    return null;
  },
});

/** Cron: enfileira as obras fora do mapa cuja busca está na hora (ver crons.ts). */
export const requestMissing = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await requestMissingAddressLookups(ctx);
    return null;
  },
});
