import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useAction, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ArrowLeft, ClipboardList } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { CaseDetail, CaseDueBadge } from "./case-detail";

type CaseRow = FunctionReturnType<typeof api.whatsappCases.list>["cases"][number];
type View = "mine" | "open" | "closed";

const VIEWS: { value: View; label: string }[] = [
  { value: "mine", label: "Comigo" },
  { value: "open", label: "Em aberto" },
  { value: "closed", label: "Encerrados" },
];

const EMPTY: Record<View, string> = {
  mine: "Nenhum atendimento com você. Para criar um, abra uma conversa e use “Abrir atendimento”.",
  open: "Nenhum atendimento em aberto.",
  closed: "Nenhum atendimento encerrado.",
};

/** Fila: só o que tem protocolo, com o prazo mais próximo primeiro. */
export function CasesQueue({
  selectedId,
  onSelect,
  onOpenConversation,
}: {
  selectedId: Id<"whatsappCases"> | null;
  onSelect: (caseId: Id<"whatsappCases"> | null) => void;
  onOpenConversation: (row: CaseRow) => void;
}) {
  const me = useQuery(api.users.getCurrentUser);
  const [view, setView] = useState<View>("mine");
  const result = useQuery(api.whatsappCases.list, {
    status: view === "closed" ? "closed" : "open",
  });
  const detail = useQuery(api.whatsappCases.get, selectedId ? { caseId: selectedId } : "skip");
  const listInboxes = useAction(api.whatsapp.listAccountInboxes);
  const [lines, setLines] = useState<{ ids: number[]; sendEnabled: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;
    listInboxes({})
      .then((found) => {
        if (cancelled) return;
        setLines({ ids: found.inboxes.map((inbox) => inbox.id), sendEnabled: found.sendEnabled });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [listInboxes]);

  const rows =
    result && me
      ? result.cases.filter((row) => view !== "mine" || row.assigneeId === me._id)
      : undefined;
  const attendsLine =
    detail?.chatwootInboxId != null && lines !== null && lines.ids.includes(detail.chatwootInboxId);
  const notifyBlocked = !attendsLine
    ? "Só quem atende a linha pode avisar o cliente."
    : lines?.sendEnabled
      ? null
      : "O envio está desligado neste ambiente.";

  return (
    <div className="flex h-full min-h-0 bg-white">
      <aside
        className={cn(
          "flex min-h-0 w-full flex-col border-r border-[#dfe5ee] md:w-[380px] md:shrink-0",
          selectedId && "max-md:hidden"
        )}
      >
        <div className="flex shrink-0 gap-1 px-3 py-3" role="group" aria-label="Filtro">
          {VIEWS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={view === option.value}
              onClick={() => setView(option.value)}
              className={cn(
                "rounded-full px-3 py-1 text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-primary",
                view === option.value
                  ? "bg-primary/12 text-primary"
                  : "bg-[#f0f3f8] text-slate-600 hover:bg-[#e6ebf3]"
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-auto border-t border-[#e9edf2]">
          {rows === undefined ? (
            <p className="px-6 py-8 text-center text-slate-500">Carregando atendimentos...</p>
          ) : rows.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-balance text-slate-500">{EMPTY[view]}</p>
          ) : (
            <ul>
              {rows.map((row) => (
                <li key={row._id} className="border-b border-[#e9edf2]">
                  <button
                    type="button"
                    aria-current={row._id === selectedId ? "true" : undefined}
                    onClick={() => onSelect(row._id)}
                    className={cn(
                      "block w-full space-y-1 px-4 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
                      row._id === selectedId ? "bg-[#e6ecf5]" : "hover:bg-[#f4f6fa]"
                    )}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-slate-500">{row.protocol}</span>
                      <CaseDueBadge row={row} />
                    </span>
                    <span className="block truncate font-medium text-slate-900">{row.subject}</span>
                    <span className="block truncate text-[13px] text-slate-500">
                      {[row.customerName ?? row.contactName ?? row.contactPhone, row.assigneeName]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {result?.truncated ? (
            <p className="px-6 py-4 text-center text-xs text-slate-500">
              Mostrando os 300 primeiros.
            </p>
          ) : null}
        </div>
      </aside>
      <main className={cn("min-w-0 flex-1 overflow-auto", !selectedId && "max-md:hidden")}>
        {!selectedId ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-slate-500">
            <ClipboardList className="size-10 text-slate-300" strokeWidth={1.5} />
            <p>Escolha um atendimento para ver o resumo e o histórico.</p>
          </div>
        ) : (
          <div className="mx-auto max-w-2xl px-4 py-5 md:px-8 md:py-8">
            <Button
              variant="ghost"
              size="sm"
              className="mb-3 -ml-2 md:hidden"
              onClick={() => onSelect(null)}
            >
              <ArrowLeft /> Atendimentos
            </Button>
            {detail === undefined ? (
              <p className="text-slate-500">Carregando...</p>
            ) : detail === null ? (
              <p className="text-slate-500">
                Este atendimento não existe ou é de uma linha que você não atende.
              </p>
            ) : (
              <CaseDetail
                key={detail._id}
                detail={detail}
                attendsLine={attendsLine}
                notifyBlocked={notifyBlocked}
                onOpenConversation={attendsLine ? () => onOpenConversation(detail) : undefined}
              />
            )}
          </div>
        )}
      </main>
    </div>
  );
}
