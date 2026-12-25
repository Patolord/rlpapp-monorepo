import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { isCaseOverdue } from "@rlpapp/shared/whatsapp/cases";
import { useQuery } from "convex/react";
import { useState } from "react";

import { useCan } from "@/hooks/use-can";
import { cn } from "@/lib/utils";

import { CasesQueue } from "./cases-queue";
import { FollowUpsList } from "./follow-ups";
import { InboxWorkspace } from "./inbox-workspace";

export type AtendimentosSearch = {
  aba?: "protocolos" | "propostas";
  /** Atendimento aberto (o aviso do celular chega por aqui). */
  atendimento?: string;
};

export function AtendimentosPage({
  search,
  onSearchChange,
}: {
  search: AtendimentosSearch;
  onSearchChange: (search: AtendimentosSearch) => void;
}) {
  const mine = useQuery(api.whatsappCases.listMine);
  // Telefone que "Ver conversa" manda procurar na outra aba.
  const [phone, setPhone] = useState<string>();
  const queue = search.aba === "protocolos" || search.atendimento !== undefined;
  // As propostas vêm do quadro de orçamentos.
  const canFollowUp = useCan("orcamentos.quadro.read");
  const followUps = !queue && canFollowUp && search.aba === "propostas";
  const now = Date.now();
  const overdue = (mine?.cases ?? []).filter((row) => isCaseOverdue(row, now)).length;

  const tabs = [
    { label: "Conversas", active: !queue && !followUps, select: () => onSearchChange({}) },
    { label: "Com protocolo", active: queue, select: () => onSearchChange({ aba: "protocolos" }) },
    ...(canFollowUp
      ? [
          {
            label: "Propostas para retomar",
            active: followUps,
            select: () => onSearchChange({ aba: "propostas" }),
          },
        ]
      : []),
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <nav
        aria-label="Atendimentos"
        className="flex shrink-0 gap-5 border-t border-b border-[#dfe5ee] bg-white px-4"
      >
        {tabs.map((tab, index) => (
          <button
            key={tab.label}
            type="button"
            aria-current={tab.active ? "page" : undefined}
            onClick={tab.select}
            className={cn(
              "-mb-px flex items-center gap-2 border-b-2 py-2.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-primary",
              tab.active
                ? "border-primary text-primary"
                : "border-transparent text-slate-600 hover:text-slate-900"
            )}
          >
            {tab.label}
            {index === 1 && overdue > 0 ? (
              <span className="rounded-full bg-rose-100 px-1.5 text-xs font-semibold text-rose-800 tabular-nums">
                {overdue} {overdue === 1 ? "vencido" : "vencidos"}
              </span>
            ) : null}
          </button>
        ))}
      </nav>
      <div className="min-h-0 flex-1">
        {queue ? (
          <CasesQueue
            selectedId={(search.atendimento as Id<"whatsappCases"> | undefined) ?? null}
            onSelect={(caseId) =>
              onSearchChange({ aba: "protocolos", atendimento: caseId ?? undefined })
            }
            onOpenConversation={(row) => {
              setPhone(row.contactPhone ?? row.contactName ?? undefined);
              onSearchChange({});
            }}
          />
        ) : followUps ? (
          <FollowUpsList
            onOpenConversation={(row) => {
              setPhone(row.contactPhone ?? row.contactName ?? undefined);
              onSearchChange({});
            }}
          />
        ) : (
          <InboxWorkspace initialSearch={phone} />
        )}
      </div>
    </div>
  );
}
