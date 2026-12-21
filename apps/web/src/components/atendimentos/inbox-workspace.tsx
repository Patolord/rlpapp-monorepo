import { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { useAction, useQuery } from "convex/react";
import { MessageCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { ConversationList } from "@/components/atendimentos/conversation-list";
import { ConversationThread } from "@/components/atendimentos/conversation-thread";
import { ContextPanel } from "@/components/atendimentos/context-panel";
import { MetricsBar } from "@/components/atendimentos/metrics-bar";
import { useCan } from "@/hooks/use-can";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getErrorMessage } from "@/lib/errors";

type StatusFilter = NonNullable<
  FunctionArgs<typeof api.whatsapp.listAccountConversations>["status"]
>;
type Conversation = FunctionReturnType<
  typeof api.whatsapp.listAccountConversations
>["conversations"][number];

// O Chatwoot não avisa o app de mensagens novas; a lista é atualizada por polling.
const POLL_MS = 8000;
const METRICS_POLL_MS = 30000;

export function InboxWorkspace() {
  const canWrite = useCan("atendimentos.write");
  const listInboxes = useAction(api.whatsapp.listAccountInboxes);
  const listConversations = useAction(api.whatsapp.listAccountConversations);
  const getMetrics = useAction(api.whatsapp.getMetrics);
  const [configured, setConfigured] = useState<boolean | null>(null);
  // null até a resposta chegar: o campo fica liberado e o backend recusa se for o caso.
  const [sendEnabled, setSendEnabled] = useState<boolean | null>(null);
  // Sem `atendimentos.todas_linhas` (nem admin no Chatwoot), só as linhas de que a pessoa é membro.
  const [allInboxes, setAllInboxes] = useState(true);
  const [configMessage, setConfigMessage] = useState<string | null>(null);
  const [inboxes, setInboxes] = useState<
    FunctionReturnType<typeof api.whatsapp.listAccountInboxes>["inboxes"]
  >([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [metrics, setMetrics] = useState<FunctionReturnType<
    typeof api.whatsapp.getMetrics
  > | null>(null);
  const [loadingList, setLoadingList] = useState(true);

  const [inboxFilter, setInboxFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("open");
  const [search, setSearch] = useState("");
  const [searchDraft, setSearchDraft] = useState("");
  const [pages, setPages] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  // A conversa aberta continua na tela mesmo que saia da lista (outro filtro,
  // resolvida por um colega); a cópia é atualizada sempre que ela volta na lista.
  const [selectedSnapshot, setSelectedSnapshot] = useState<Conversation | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});

  const selectedId = selectedSnapshot?.id ?? null;
  const markListRead = useCallback((conversationId: number) => {
    setConversations((current) =>
      current.map((row) => (row.id === conversationId ? { ...row, unreadCount: 0 } : row))
    );
  }, []);
  const inboxNames = useMemo(
    () => new Map(inboxes.map((inbox) => [inbox.id, inbox.name])),
    [inboxes]
  );
  const selected = useMemo(
    () => conversations.find((row) => row.id === selectedId) ?? selectedSnapshot,
    [conversations, selectedId, selectedSnapshot]
  );

  const context = useQuery(
    api.whatsapp.getContext,
    selected
      ? {
          chatwootConversationId: selected.id,
          chatwootContactId: selected.sender.id ?? undefined,
          phone: selected.sender.phoneNumber ?? undefined,
        }
      : "skip"
  );

  useEffect(() => {
    let cancelled = false;
    listInboxes({})
      .then((result) => {
        if (cancelled) return;
        setInboxes(result.inboxes);
        setSendEnabled(result.sendEnabled);
        setAllInboxes(result.allInboxes);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [listInboxes]);

  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    const load = () => {
      if (document.visibilityState === "hidden") return;
      const request = ++generation;
      getMetrics({})
        .then((result) => {
          if (!cancelled && request === generation) setMetrics(result);
        })
        .catch(() => {});
    };
    load();
    const timer = window.setInterval(load, METRICS_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [getMetrics]);

  useEffect(() => {
    let cancelled = false;
    // Um polling pode começar antes do anterior responder; só a resposta do
    // pedido mais recente vale.
    let generation = 0;
    setLoadingList(true);
    const inboxId = inboxFilter === "all" ? undefined : Number(inboxFilter);
    const load = async (force: boolean) => {
      if (!force && document.visibilityState === "hidden") return;
      const request = ++generation;
      try {
        const result = await listConversations({
          inboxId,
          status: statusFilter,
          search: search.trim() || undefined,
          pages,
        });
        if (cancelled || request !== generation) return;
        setConfigured(result.configured);
        setConfigMessage(result.message);
        // Falha passageira do Chatwoot mantém a lista (e a conversa aberta) na tela.
        if (!result.configured || result.message === null) {
          setConversations(result.conversations);
          setHasMore(result.hasMore);
        }
      } catch (error) {
        if (cancelled || request !== generation) return;
        setConfigured(true);
        setConfigMessage(getErrorMessage(error, "Não foi possível carregar as conversas."));
      } finally {
        if (!cancelled) setLoadingList(false);
      }
    };
    void load(true);
    const timer = window.setInterval(() => void load(false), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [inboxFilter, listConversations, pages, search, statusFilter]);

  useEffect(() => {
    // Nada abre sozinho: abrir marca como lida no Chatwoot, e isso é ato de quem atende.
    setSelectedSnapshot((current) =>
      current ? (conversations.find((row) => row.id === current.id) ?? current) : null
    );
  }, [conversations]);

  function changeFilter(apply: () => void) {
    apply();
    setPages(1);
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#f7f8fc]">
      <div className="shrink-0 space-y-3 border-b border-slate-100 bg-white px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              WhatsApp
            </p>
            <h1 className="text-xl font-bold tracking-tight">Atendimentos</h1>
          </div>
          <MetricsBar metrics={metrics} />
        </div>
        {configured === false && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
            {configMessage ??
              "Chatwoot não configurado neste ambiente. Defina CHATWOOT_API_TOKEN no Convex."}
          </div>
        )}
        {configured && configMessage && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-950">
            {configMessage}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Select
            value={inboxFilter}
            onValueChange={(value) => changeFilter(() => setInboxFilter(value))}
          >
            <SelectTrigger className="w-[240px] bg-white">
              <SelectValue placeholder="Linha" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{allInboxes ? "Todas as linhas" : "Minhas linhas"}</SelectItem>
              {inboxes.map((inbox) => (
                <SelectItem key={inbox.id} value={String(inbox.id)}>
                  {inbox.name}
                  {inbox.phoneNumber ? ` · ${inbox.phoneNumber}` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={statusFilter}
            onValueChange={(value) => changeFilter(() => setStatusFilter(value as StatusFilter))}
          >
            <SelectTrigger className="w-[160px] bg-white">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="open">Abertas</SelectItem>
              <SelectItem value="pending">Pendentes</SelectItem>
              <SelectItem value="snoozed">Adiadas</SelectItem>
              <SelectItem value="resolved">Resolvidas</SelectItem>
              <SelectItem value="all">Todas</SelectItem>
            </SelectContent>
          </Select>
          <form
            className="min-w-[200px] flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              changeFilter(() => setSearch(searchDraft));
            }}
          >
            <Input
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              placeholder="Buscar nome ou telefone"
              className="bg-white"
            />
          </form>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[280px_minmax(0,1fr)_340px]">
        <ConversationList
          conversations={conversations}
          selectedId={selectedId}
          loading={loadingList}
          onSelect={setSelectedSnapshot}
          inboxNames={inboxNames}
          hasMore={hasMore}
          onLoadMore={() => setPages((current) => current + 1)}
        />
        {selected ? (
          <ConversationThread
            key={`conversa-${selected.id}`}
            conversation={selected}
            inboxName={
              selected.inboxId != null ? (inboxNames.get(selected.inboxId) ?? null) : null
            }
            canWrite={canWrite}
            sendEnabled={sendEnabled}
            onRead={markListRead}
            draft={drafts[selected.id] ?? ""}
            onDraftChange={(draft) =>
              setDrafts((current) => ({ ...current, [selected.id]: draft }))
            }
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 border-x border-slate-100 bg-white text-center">
            <MessageCircle className="size-8 text-slate-300" />
            <p className="text-sm text-muted-foreground">
              Selecione uma conversa para ver as mensagens.
            </p>
          </div>
        )}
        <ContextPanel
          key={`contexto-${selected?.id ?? "nenhuma"}`}
          conversation={selected}
          context={context}
          canWrite={canWrite}
        />
      </div>
    </div>
  );
}
