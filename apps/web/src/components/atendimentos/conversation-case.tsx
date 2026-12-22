import { FilePlus2 } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { ConversationCases } from "@/hooks/use-conversation-cases";

import { CaseDetail } from "./case-detail";

/** O atendimento da conversa, no painel ao lado dela. */
export function ConversationCase({
  cases,
  error,
  canWrite,
  notifyBlocked,
  onOpenCase,
  onChanged,
}: {
  cases: ConversationCases | null;
  error: string | null;
  canWrite: boolean;
  notifyBlocked: string | null;
  onOpenCase: () => void;
  onChanged: () => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const shared = { attendsLine: true, notifyBlocked, onChanged };
  return (
    <section className="space-y-3 bg-white px-6 py-4">
      <h3 className="text-sm text-slate-500">Atendimento</h3>
      {error ? (
        <p role="alert" className="text-sm text-rose-700">
          {error}
        </p>
      ) : !cases ? (
        <p className="text-sm text-muted-foreground">Buscando atendimento...</p>
      ) : cases.current ? (
        <CaseDetail key={cases.current._id} detail={cases.current} {...shared} />
      ) : (
        <>
          <p className="text-sm text-slate-600">
            Conversa direta, sem protocolo. Abra um atendimento quando o pedido precisar de
            responsável e prazo.
          </p>
          {canWrite ? (
            <Button size="sm" onClick={onOpenCase}>
              <FilePlus2 /> Abrir atendimento
            </Button>
          ) : null}
        </>
      )}
      {cases && cases.previous.length > 0 ? (
        <div className="space-y-1 border-t border-slate-100 pt-3">
          <p className="text-xs text-slate-500">Anteriores</p>
          {cases.previous.map((row) => (
            <div key={row._id}>
              <button
                type="button"
                aria-expanded={expanded === row._id}
                onClick={() => setExpanded(expanded === row._id ? null : row._id)}
                className="-mx-2 w-[calc(100%+1rem)] rounded-md px-2 py-1.5 text-left text-sm hover:bg-[#f4f6fa]"
              >
                <span className="block font-mono text-xs text-slate-500">{row.protocol}</span>
                <span className="block truncate font-medium text-slate-800">{row.subject}</span>
              </button>
              {expanded === row._id ? (
                <div className="py-3">
                  <CaseDetail detail={row} {...shared} />
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
