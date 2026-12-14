"use node";

import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction } from "./_generated/server";
import { externalRefArgs } from "./model/kernel/externalRef";
// Both modules run in Node.
// eslint-disable-next-line @convex-dev/import-wrong-runtime
import { loadWorkspacePdf } from "./model/procurement/takeoffPdfSource";
import { projectDocumentTechnicianAccess } from "./schema/engineering";

// Parte Node de projectDocuments:attachPdf: baixa ou decodifica o PDF, guarda
// no storage e cadastra o documento. O arquivo nunca passa como argumento
// entre funções.
export const attachPdf = internalAction({
  args: {
    projectId: v.id("projects"),
    name: v.string(),
    description: v.optional(v.string()),
    technicianAccess: v.optional(projectDocumentTechnicianAccess),
    allowedTechnicianIds: v.optional(v.array(v.id("users"))),
    ...externalRefArgs,
    contentBase64: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
  },
  returns: v.object({
    documentId: v.id("projectDocuments"),
    created: v.boolean(),
  }),
  handler: async (
    ctx,
    { contentBase64, sourceUrl, ...fields }
  ): Promise<{ documentId: Id<"projectDocuments">; created: boolean }> => {
    const existing: Id<"projectDocuments"> | null = await ctx.runQuery(
      internal.projectDocuments.findAttached,
      {
        projectId: fields.projectId,
        externalSource: fields.externalSource,
        externalId: fields.externalId,
      }
    );
    if (existing) return { documentId: existing, created: false };

    const { blob } = await loadWorkspacePdf({ contentBase64, sourceUrl });
    const storageId = await ctx.storage.store(blob);
    try {
      return await ctx.runMutation(internal.projectDocuments.commitAttachedPdf, {
        ...fields,
        storageId,
      });
    } catch (error) {
      await ctx.storage.delete(storageId).catch(() => undefined);
      throw error;
    }
  },
});
