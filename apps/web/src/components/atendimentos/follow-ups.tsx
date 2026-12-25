import { api } from "@rlpapp/backend/convex/_generated/api";
import { useAction, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";
import { quietLabel } from "@/lib/atendimentos/quiet-time";
import { getErrorMessage } from "@/lib/errors";

type FollowUps = FunctionReturnType<typeof api.whatsappFollowUps.list>;
export type FollowUp = FollowUps["proposals"][number];

type Props = { onOpenConversation: (row: FollowUp) => void };

/** Propostas concluídas em que a conversa parou depois da nossa última mensagem. */
export function FollowUpsList(props: Props) {
  const user = useQuery(api.users.getCurrentUser);
  if (!user) return null;
  // Ao trocar de linha, as propostas da anterior saem da tela.
  return <LineFollowUps key={`${user._id}|${user.whatsappInboxId}`} {...props} />;
}

function LineFollowUps({ onOpenConversation }: Props) {
  const canWrite = useCan("atendimentos.write");
  const load = useAction(api.whatsappFollowUps.list);
  const dismiss = useMutation(api.whatsappFollowUps.dismiss);
  const [result, setResult] = useState<FollowUps | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    load({})
      .then((found) => {
        if (!cancelled) setResult(found);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(getErrorMessage(caught, "Não foi possível carregar as propostas."));
      });
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function onDismiss(row: FollowUp) {
    setDismissing(row.linkConversationId);
    try {
      await dismiss({
        linkConversationId: row.linkConversationId,
        budgetCardId: row.budgetCardId,
      });
      setResult((current) =>
        current
          ? {
              ...current,
              proposals: current.proposals.filter(
                (item) => item.linkConversationId !== row.linkConversationId
              ),
            }
          : current
      );
    } catch (caught) {
      toast.error(getErrorMessage(caught, "Não foi possível tirar a proposta da lista."));
      // O vínculo pode ter mudado desde que a lista abriu.
      await load({}).then(setResult, () => undefined);
    } finally {
      setDismissing(null);
    }
  }

  const now = Date.now();
  return (
    <div className="h-full overflow-auto bg-white">
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-6">
        <p className="text-sm text-slate-600">
          Orçamentos concluídos, ligados a uma conversa, em que o cliente não respondeu há 3 dias ou
          mais.
        </p>
        {error ? (
          <p role="alert" className="text-sm text-rose-700">
            {error}
          </p>
        ) : !result ? (
          <p className="text-sm text-slate-500">Buscando propostas...</p>
        ) : result.proposals.length === 0 ? (
          <p className="text-sm text-slate-500">
            Nenhuma proposta para retomar. Para acompanhar uma, abra a conversa e vincule o
            orçamento no painel do contato.
          </p>
        ) : (
          <ul className="divide-y divide-[#e9edf2] border-y border-[#e9edf2]">
            {result.proposals.map((row) => (
              <li
                key={row.budgetCardId}
                className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <p className="font-medium text-slate-900">{row.title}</p>
                  <p className="text-[13px] text-slate-600">
                    {[...new Set([row.prcNumber, row.customerName, row.contactName ?? row.contactPhone])]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {row.lastMessage ? (
                    <p className="line-clamp-2 text-[13px] text-slate-500">
                      Última mensagem nossa: {row.lastMessage}
                    </p>
                  ) : null}
                  <p className="text-[13px] font-medium text-amber-800">
                    {quietLabel(row.lastActivityAt, now)}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" onClick={() => onOpenConversation(row)}>
                    Ver conversa
                  </Button>
                  {canWrite ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={dismissing === row.linkConversationId}
                      onClick={() => void onDismiss(row)}
                    >
                      Não retomar
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
        {result?.truncated ? (
          <p className="text-xs text-slate-500">
            Há mais propostas do que cabem aqui. Tire da lista as que já fecharam ou não valem
            insistir.
          </p>
        ) : null}
      </div>
    </div>
  );
}
