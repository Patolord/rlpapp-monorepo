import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { removeAnsweredDraft } from "./replyDrafts";

export type SentReply = {
  conversationId: number;
  messageId: number;
  length: number;
  /** Quando o envio começou. */
  startedAt: number;
  templateName?: string;
};

/**
 * No Chatwoot toda resposta sai como o dono do token; a auditoria guarda quem
 * do rlpapp enviou.
 */
export async function recordSentReply(
  ctx: MutationCtx,
  user: Doc<"users">,
  sent: SentReply
): Promise<void> {
  await removeAnsweredDraft(ctx, sent.conversationId, sent.startedAt);
  await logAudit(ctx, user, {
    action: "create",
    tableName: "whatsappMessages",
    recordId: `${sent.conversationId}:${sent.messageId}`,
    entityLabel: `Conversa ${sent.conversationId}`,
    details: sent.templateName
      ? `Modelo "${sent.templateName}" enviado pelo WhatsApp`
      : `Resposta enviada pelo WhatsApp (${sent.length} caracteres)`,
    source: "chatwoot",
  });
}
