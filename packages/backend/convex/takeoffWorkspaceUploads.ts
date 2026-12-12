"use node";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction } from "./_generated/server";
import { notFound } from "./lib/domainErrors";
// Both modules run in Node.
// eslint-disable-next-line @convex-dev/import-wrong-runtime
import { loadWorkspacePdf } from "./model/procurement/takeoffPdfSource";
import {
  type AttachTakeoffWorkspacePdfResult,
  attachTakeoffWorkspacePdfArgs,
  attachTakeoffWorkspacePdfResultValidator,
  prepareLinkedProjectJson,
} from "./model/procurement/takeoffWorkspacePdf";

export const attachPdf = internalAction({
  args: attachTakeoffWorkspacePdfArgs,
  returns: attachTakeoffWorkspacePdfResultValidator,
  handler: async (ctx, args): Promise<AttachTakeoffWorkspacePdfResult> => {
    const workspace = await ctx.runQuery(internal.takeoffWorkspaces.getDoc, {
      id: args.workspaceId,
    });
    if (!workspace) throw notFound("Levantamento não encontrado.");

    const { blob, pageCount } = await loadWorkspacePdf(args);
    let existingJson: string | null = null;
    if (workspace.projectStorageId) {
      const project = await ctx.storage.get(workspace.projectStorageId);
      if (!project) throw notFound("Não foi possível ler o levantamento atual. Recarregue e tente novamente.");
      existingJson = await project.text();
    }

    const stored: Id<"_storage">[] = [];
    try {
      const storageId = await ctx.storage.store(blob);
      stored.push(storageId);
      const fileName = args.fileName.trim().slice(0, 260) || "planta.pdf";
      const linked = prepareLinkedProjectJson(workspace, existingJson, storageId, fileName, pageCount);
      let projectStorageId = workspace.projectStorageId;
      if (!linked.unchanged || !projectStorageId) {
        projectStorageId = await ctx.storage.store(new Blob([linked.json], { type: "application/json" }));
        stored.push(projectStorageId);
      }

      return await ctx.runMutation(internal.takeoffWorkspaces.commitAttachedPdf, {
        workspaceId: args.workspaceId,
        storageId,
        fileName,
        projectStorageId,
        expectedRevision: workspace.revision,
        previousProjectStorageId: workspace.projectStorageId,
        drawingId: linked.drawingId,
        drawingCount: linked.drawingCount,
      });
    } catch (error) {
      await Promise.all(stored.map((id) => ctx.storage.delete(id).catch(() => undefined)));
      throw error;
    }
  },
});
