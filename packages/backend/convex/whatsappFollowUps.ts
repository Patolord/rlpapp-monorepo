import { type Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import { internalQuery } from "./_generated/server";
import { atendimentosReadAction, atendimentosWriteMutation, requireUser } from "./lib/rbac";
import {
  dismissFollowUp,
  followUpValidator,
  listProposalLinks,
  proposalLinkValidator,
  quietProposals,
} from "./model/whatsapp/followUps";
import { requireInbox, scopeOf } from "./model/whatsapp/scope";

const resultValidator = v.object({ proposals: v.array(followUpValidator), truncated: v.boolean() });
const linksValidator = v.object({ proposals: v.array(proposalLinkValidator), truncated: v.boolean() });

/** Propostas concluídas sem resposta do cliente. Exige também `orcamentos.quadro.read`. */
export const list = atendimentosReadAction({
  args: {},
  returns: resultValidator,
  handler: async (ctx): Promise<Infer<typeof resultValidator>> => {
    const scope = await scopeOf(ctx);
    requireInbox(scope);
    const found: Infer<typeof linksValidator> = await ctx.runQuery(
      internal.whatsappFollowUps.links,
      {}
    );
    return {
      proposals: await quietProposals(found.proposals, scope.inboxId, Date.now()),
      truncated: found.truncated,
    };
  },
});

export const links = internalQuery({
  args: {},
  returns: linksValidator,
  handler: async (ctx) => await listProposalLinks(ctx, await requireUser(ctx)),
});

/** Tira a proposta da lista: fechou, perdeu ou não vale insistir. */
export const dismiss = atendimentosWriteMutation({
  args: { linkConversationId: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await dismissFollowUp(ctx, ctx.user, args.linkConversationId);
    return null;
  },
});
