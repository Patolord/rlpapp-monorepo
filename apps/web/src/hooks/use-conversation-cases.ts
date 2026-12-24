import { api } from "@rlpapp/backend/convex/_generated/api";
import { markOf } from "@rlpapp/shared/whatsapp/changes";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useEffect, useState } from "react";

import { startPolling } from "@/lib/atendimentos/polling";
import { getErrorMessage } from "@/lib/errors";

export type ConversationCases = FunctionReturnType<typeof api.whatsappCases.ofConversation>;

const POLL_MS = 30_000;

/** Atendimentos da conversa aberta. A action confirma a linha no Chatwoot, então não é reativa. */
export function useConversationCases(conversationId: number | null) {
  const load = useAction(api.whatsappCases.pollOfConversation);
  const [state, setState] = useState<{
    conversationId: number;
    cases: ConversationCases | null;
    error: string | null;
  } | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (conversationId === null) return;
    let cancelled = false;
    let generation = 0;
    // O que este efeito já recebeu; vazio pede tudo de novo.
    let known = "";
    const refresh = async () => {
      const request = ++generation;
      try {
        const cases = await load({ chatwootConversationId: conversationId, known });
        if (cancelled || request !== generation || cases === null) return;
        known = markOf(cases);
        setState({ conversationId, cases, error: null });
      } catch (error) {
        if (cancelled || request !== generation) return;
        known = "";
        const message = getErrorMessage(error, "Não foi possível consultar os atendimentos.");
        setState({ conversationId, cases: null, error: message });
      }
    };
    void refresh();
    const stop = startPolling(() => void refresh(), POLL_MS);
    return () => {
      cancelled = true;
      stop();
    };
  }, [conversationId, load, revision]);

  const reload = useCallback(() => setRevision((value) => value + 1), []);
  // O resultado de outra conversa não vale para esta.
  const current = state?.conversationId === conversationId ? state : null;
  return { cases: current?.cases ?? null, error: current?.error ?? null, reload };
}
