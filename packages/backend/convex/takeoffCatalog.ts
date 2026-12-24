import { v } from "convex/values";
import { engineeringOrPurchasingQuery } from "./lib/rbac";
import { takeoffCatalogItemValidator } from "./model/procurement/takeoffCatalog";
import {
  takeoffCatalogContent,
  takeoffCatalogVersion,
} from "./model/procurement/takeoffCatalogContent";
import { takeoffKitValidator } from "./model/procurement/takeoffKits";
import { takeoffSettingsValidator } from "./model/procurement/takeoffSettings";

const catalogValidator = v.object({
  generatedAt: v.number(),
  items: v.array(takeoffCatalogItemValidator),
  kits: v.array(takeoffKitValidator),
  ...takeoffSettingsValidator.fields,
});

/**
 * Catalog consumed by the RLP Takeoff desktop app, signed in with the company
 * account (see `takeoffAuth.ts`): called with the user's own JWT, so access
 * follows the user's permissions. The materials with their current price plus
 * the company's kit presets (`takeoffKits`) and the other settings
 * (`takeoffSettings`: weights, prices per kg, VRF brands, labour, duct
 * normas), which the app takes as its defaults and caches for offline use.
 */
export const current = engineeringOrPurchasingQuery({
  args: {},
  returns: catalogValidator,
  handler: async (ctx) => {
    const generatedAt = Date.now();
    return { generatedAt, ...(await takeoffCatalogContent(ctx, generatedAt)) };
  },
});

/**
 * `current`, sent only when it differs from the copy the caller already has:
 * `knownVersion` is the `version` that came with that copy. `catalog` is null
 * when nothing changed.
 */
export const currentIfChanged = engineeringOrPurchasingQuery({
  args: { knownVersion: v.optional(v.string()) },
  returns: v.object({
    version: v.string(),
    generatedAt: v.number(),
    catalog: v.union(catalogValidator, v.null()),
  }),
  handler: async (ctx, args) => {
    const generatedAt = Date.now();
    const content = await takeoffCatalogContent(ctx, generatedAt);
    const version = await takeoffCatalogVersion(content);
    return {
      version,
      generatedAt,
      catalog: version === args.knownVersion ? null : { generatedAt, ...content },
    };
  },
});
