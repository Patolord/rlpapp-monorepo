import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { FolderOpen, Link2, Link2Off } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { stageLabel } from "@/lib/engenharia/budget-board";

type Context = FunctionReturnType<typeof api.whatsapp.getContext>;
type Card = FunctionReturnType<typeof api.budgetBoard.forConversation>["options"][number];

export function ConversationBudgets({
  context,
  canWrite,
  busy,
  onChange,
}: {
  context: Context;
  canWrite: boolean;
  busy: boolean;
  onChange: (id: Id<"budgetCards"> | null) => Promise<boolean>;
}) {
  const [search, setSearch] = useState("");
  const linkedId = context.link?.budgetCardId ?? undefined;
  const searching = search.trim().length >= 2;
  const cards = useQuery(api.budgetBoard.forConversation, {
    linkedId,
    customerId: context.customer?._id,
    client: context.customer?.name ?? context.sender.company ?? undefined,
    legalName: context.customer?.legalName ?? undefined,
    search: searching ? search : undefined,
  });

  function renderCard(card: Card) {
    const linked = linkedId === card._id;
    const url = card.folder?.webUrl;
    return (
      <article
        key={card._id}
        className="space-y-1 border-l-2 border-slate-200 pl-3 text-sm data-[linked=true]:border-primary"
        data-linked={linked}
      >
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {card.prcNumber ? <strong className="tabular-nums">{card.prcNumber}</strong> : null}
          <Badge variant="info">{stageLabel(card.stage)}</Badge>
        </div>
        <p className="font-medium text-slate-900">{card.title}</p>
        {card.client ? <p className="text-xs text-slate-600">{card.client}</p> : null}
        <p className="text-xs text-slate-500">
          {card.assignees.map((user) => user.name).join(", ") || "Sem responsável"}
        </p>
        {!linked && !searching && !card.customerId ? (
          <p className="text-xs text-slate-500">Sugestão pelo nome da empresa</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {url?.startsWith("https://") ? (
            <a
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <FolderOpen className="size-3.5" /> Abrir pasta
            </a>
          ) : null}
          {canWrite && !linked ? (
            <Button
              variant="outline"
              size="xs"
              disabled={busy}
              onClick={async () => {
                if (await onChange(card._id)) setSearch("");
              }}
            >
              <Link2 /> {linkedId ? "Trocar vínculo" : "Vincular"}
            </Button>
          ) : null}
        </div>
      </article>
    );
  }

  return (
    <section className="space-y-3 bg-white px-6 py-4 [overflow-wrap:anywhere]">
      {linkedId ? (
        <>
          <div className="flex items-center justify-between gap-1">
            <h3 className="text-sm text-slate-500">Orçamento vinculado</h3>
            {canWrite ? (
              <Button variant="ghost" size="xs" disabled={busy} onClick={() => void onChange(null)}>
                <Link2Off /> Desvincular
              </Button>
            ) : null}
          </div>
          {cards?.linked ? (
            renderCard(cards.linked)
          ) : cards ? (
            <p className="text-sm text-muted-foreground">Orçamento excluído do quadro.</p>
          ) : null}
        </>
      ) : null}
      <h3 className="text-sm text-slate-500">Propostas em aberto</h3>
      {canWrite ? (
        <Input
          className="h-9"
          aria-label="Buscar orçamento para vincular"
          placeholder="Buscar por nº, obra ou cliente"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      ) : null}
      {!cards ? (
        <p className="text-xs text-muted-foreground">Buscando orçamentos…</p>
      ) : cards.options.length ? (
        <div className="max-h-80 space-y-4 overflow-auto">{cards.options.map(renderCard)}</div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {searching
            ? "Nenhum orçamento em aberto encontrado."
            : linkedId
              ? "Nenhuma outra proposta em aberto."
              : context.customer || context.sender.company
                ? "Nenhuma proposta em aberto para este cliente."
                : "Vincule um cliente para ver as propostas dele."}
        </p>
      )}
    </section>
  );
}
