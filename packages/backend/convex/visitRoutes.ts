import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation } from "./_generated/server";
import { ordensQuery } from "./lib/rbac";
import { type AddressLookupResult, geocodeAddress } from "./model/engineering/addressGeocoder";
import { dayStops, dayStopValidator } from "./model/serviceOrders/dayRoutes";
import { claimNextPlace, requestMissingPlaces, savePlace } from "./model/serviceOrders/places";

// Rota do dia dos técnicos e a busca, no mapa, dos endereços das visitas.

/** Visitas do período [from, to), em ms: a tela pede um dia. */
export const day = ordensQuery({
  args: { from: v.number(), to: v.number() },
  returns: v.array(dayStopValidator),
  handler: async (ctx, args) => await dayStops(ctx, args),
});

export const drain = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const next: { placeId: Id<"visitPlaces">; address: string } | null = await ctx.runMutation(
      internal.visitRoutes.claimNext,
      {}
    );
    if (!next) return null;
    let result: AddressLookupResult;
    try {
      result = await geocodeAddress(next.address);
    } catch {
      result = { status: "failed" };
    }
    await ctx.runMutation(internal.visitRoutes.saveLookup, { placeId: next.placeId, result });
    return null;
  },
});

export const claimNext = internalMutation({
  args: {},
  returns: v.union(v.object({ placeId: v.id("visitPlaces"), address: v.string() }), v.null()),
  handler: async (ctx) => await claimNextPlace(ctx),
});

export const saveLookup = internalMutation({
  args: {
    placeId: v.id("visitPlaces"),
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
    await savePlace(ctx, args);
    return null;
  },
});

/** Cron: endereços das visitas da semana que ainda não têm posição (ver crons.ts). */
export const requestMissing = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await requestMissingPlaces(ctx);
    return null;
  },
});
