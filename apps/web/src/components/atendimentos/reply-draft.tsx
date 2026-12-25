import { api } from "@rlpapp/backend/convex/_generated/api";
import { templateLabel } from "@rlpapp/shared/whatsapp/templates";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { getErrorMessage } from "@/lib/errors";

export type ReplyDraft = FunctionReturnType<typeof api.whatsappDrafts.list>[number];

/** Resposta que um agente deixou pronta. Nada sai daqui: "Usar" leva para a caixa ou para o modelo. */
export function ReplyDraftCard({
  draft,
  stale,
  replyBlocked,
  sending,
  onUse,
}: {
  draft: ReplyDraft;
  /** O cliente escreveu depois do rascunho. */
  stale: boolean;
  /** Fora das 24 h: um rascunho de texto não pode mais ser enviado. */
  replyBlocked: boolean;
  /** Ao terminar, o envio limpa a caixa de texto. */
  sending: boolean;
  onUse: () => void;
}) {
  const discard = useMutation(api.whatsappDrafts.discard);
  const [discarding, setDiscarding] = useState(false);
  const expired = replyBlocked && draft.template === null;

  async function onDiscard() {
    setDiscarding(true);
    try {
      await discard({ draftId: draft._id });
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível descartar o rascunho."));
      setDiscarding(false);
    }
  }

  return (
    <section
      aria-label="Rascunho de resposta"
      className="shrink-0 border-t border-[#dfe5ee] bg-[#f0f3f8] px-3 pt-2.5 md:px-4"
    >
      <div className="rounded-lg border border-primary/25 bg-white px-3 py-2.5 text-sm">
        <p className="flex items-center gap-1.5 text-xs font-medium text-primary">
          <Sparkles className="size-3.5" />
          Rascunho{draft.agentName ? ` · ${draft.agentName}` : ""}
          {draft.template ? ` · Modelo ${templateLabel(draft.template.name)}` : ""}
        </p>
        <p className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap text-slate-900">
          {draft.content}
        </p>
        {draft.note ? <p className="mt-1.5 text-xs text-slate-600">{draft.note}</p> : null}
        {stale || expired ? (
          <p className="mt-1.5 text-xs font-medium text-amber-800">
            {expired
              ? "Passaram 24 horas da última mensagem do cliente: este texto não pode mais ser enviado."
              : "Chegou mensagem nova depois deste rascunho. Confira antes de usar."}
          </p>
        ) : null}
        <div className="mt-2 flex gap-2">
          {expired ? null : (
            <Button type="button" size="sm" disabled={sending} onClick={onUse}>
              {draft.template ? "Conferir modelo" : "Usar"}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={discarding}
            onClick={() => void onDiscard()}
          >
            Descartar
          </Button>
        </div>
      </div>
    </section>
  );
}
