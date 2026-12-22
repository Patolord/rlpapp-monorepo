import { api } from "@rlpapp/backend/convex/_generated/api";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useEffect, useState } from "react";

import { getErrorMessage } from "@/lib/errors";

export type ConversationCases = FunctionReturnType<typeof api.whatsappCases.ofConversation>;

const POLL_MS = 30_000;

/** Atendimentos da conversa aberta. A action confirma a linha no Chatwoot, então não é reativa. */
export function useConversationCases(conversationId: number | null) {
  const load = useAction(api.whatsappCases.ofConversation);
  const [state, setState] = useState<{
    conversationId: number;
    cases: ConversationCases | null;
    error: string | null;
  } | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (conversationId === null) return;
    let cancelled = false;
    let timer: number;
    async function refresh(id: number) {
      try {
        if (document.visibilityState === "hidden") return;
        const cases = await load({ chatwootConversationId: id });
        if (!cancelled) setState({ conversationId: id, cases, error: null });
      } catch (error) {
        if (cancelled) return;
        const message = getErrorMessage(error, "Não foi possível consultar os atendimentos.");
        setState({ conversationId: id, cases: null, error: message });
      } finally {
        if (!cancelled) timer = window.setTimeout(() => void refresh(id), POLL_MS);
      }
    }
    void refresh(conversationId);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [conversationId, load, revision]);

  const reload = useCallback(() => setRevision((value) => value + 1), []);
  // O resultado de outra conversa não vale para esta.
  const current = state?.conversationId === conversationId ? state : null;
  return { cases: current?.cases ?? null, error: current?.error ?? null, reload };
}
