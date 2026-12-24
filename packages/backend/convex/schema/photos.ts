import { defineTable } from "convex/server";
import { v } from "convex/values";

export const photosTables = {
  // Miniatura de uma foto do storage, gerada pelo aparelho que a enviou. Fica à
  // parte dos registros: foto antiga ou de app antigo só não tem linha aqui, e
  // as listas mostram a original.
  photoThumbs: defineTable({
    photoId: v.id("_storage"),
    thumbId: v.id("_storage"),
  }).index("by_photo", ["photoId"]),
};
