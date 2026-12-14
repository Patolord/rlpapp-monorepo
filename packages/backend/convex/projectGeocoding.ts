import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { geocodeAddress } from "./model/engineering/addressGeocoder";
import {
  addressToLookUp as readAddressToLookUp,
  saveAddressLookup,
} from "./model/engineering/projectLocation";

// Busca do endereço de uma obra no geocodificador, agendada quando o endereço
// muda ou por projects:locateByAddress. A posição achada vira o pin da obra.

export const lookup = internalAction({
  args: { projectId: v.id("projects") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const address: string | null = await ctx.runQuery(
      internal.projectGeocoding.addressToLookUp,
      args
    );
    if (!address) return null;
    const result = await geocodeAddress(address);
    await ctx.runMutation(internal.projectGeocoding.saveLookup, {
      projectId: args.projectId,
      address,
      result,
    });
    return null;
  },
});

export const addressToLookUp = internalQuery({
  args: { projectId: v.id("projects") },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    return await readAddressToLookUp(ctx, args.projectId);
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
