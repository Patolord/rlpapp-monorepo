import { v } from "convex/values";
import { authedMutation } from "./lib/rbac";
import { registerThumb } from "./model/kernel/photoThumbs";

/** Quem acabou de enviar uma foto liga a ela a miniatura usada nas listas. */
export const register = authedMutation({
  args: { photoId: v.id("_storage"), thumbId: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await registerThumb(ctx, args);
    return null;
  },
});
