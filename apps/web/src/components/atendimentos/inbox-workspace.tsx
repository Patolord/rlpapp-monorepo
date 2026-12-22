import { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { useAction, useQuery } from "convex/react";
import { Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { OpenCaseDialog } from "@/components/atendimentos/case-dialogs";
import { ConversationCase } from "@/components/atendimentos/conversation-case";
import { ConversationList } from "@/components/atendimentos/conversation-list";
import { ConversationThread } from "@/components/atendimentos/conversation-thread";
import { ContextPanel } from "@/components/atendimentos/context-panel";
import { InboxWelcome } from "@/components/atendimentos/inbox-welcome";
import { MetricsStrip } from "@/components/atendimentos/metrics-bar";
import { useCan } from "@/hooks/use-can";
import { useConversationCases } from "@/hooks/use-conversation-cases";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

type StatusFilter = NonNullable<
  FunctionArgs<typeof api.whatsapp.listAccountConversations>["status"]
>;
type Conversation = FunctionReturnType<
  typeof api.whatsapp.listAccountConversations
>["conversations"][number];

// O Chatwoot não avisa o app de mensagens novas; a lista é atualizada por polling.
const POLL_MS = 8000;
const METRICS_POLL_MS = 30000;
// Abaixo disto os dados do contato abrem por cima da conversa, como no WhatsApp Web.
const WIDE_QUERY = "(min-width: 90rem)";

const STATUS_CHIPS: { value: StatusFilter; label: string }[] = [
  { value: "open", label: "Abertas" },
  { value: "pending", label: "Pendentes" },
  { value: "snoozed", label: "Adiadas" },
  { value: "resolved", label: "Resolvidas" },
  { value: "all", label: "Todas" },
];

export function InboxWorkspace({ initialSearch }: { initialSearch?: string }) {
  const user = useQuery(api.users.getCurrentUser);
  if (!user) return null;
  // Uma mudança de linha precisa descartar a conversa, o painel e os dados já carregados.
  const key = [user._id, user.email, user.whatsappInboxId, user.permissions.join(",")].join("|");
  return <ScopedInbox key={key} initialSearch={initialSearch} />;
}

function ScopedInbox({ initialSearch = "" }: { initialSearch?: string }) {
  const canWrite = useCan("atendimentos.write");
  const listInboxes = useAction(api.whatsapp.listAccountInboxes);
  const listConversations = useAction(api.whatsapp.listAccountConversations);
  const getMetrics = useAction(api.whatsapp.getMetrics);
  const [configured, setConfigured] = useState<boolean | null>(null);
  // null até a resposta chegar: o campo fica liberado e o backend recusa se for o caso.
  const [sendEnabled, setSendEnabled] = useState<boolean | null>(null);
  const [allInboxes, setAllInboxes] = useState(false);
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
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(initialSearch ? "all" : "open");
  const [search, setSearch] = useState(initialSearch);
  const [searchDraft, setSearchDraft] = useState(initialSearch);
  const [pages, setPages] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  // A conversa aberta continua na tela mesmo que saia da lista (outro filtro,
  // resolvida por um colega); a cópia é atualizada sempre que ela volta na lista.
  const [selectedSnapshot, setSelectedSnapshot] = useState<Conversation | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [wide, setWide] = useState(false);
  // null: segue a largura da tela (aberto só quando cabe ao lado da conversa).
  const [contactChoice, setContactChoice] = useState<boolean | null>(null);
  const contactOpen = contactChoice ?? wide;

  useEffect(() => {
    const query = window.matchMedia(WIDE_QUERY);
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const selectedId = selectedSnapshot?.id ?? null;
  const markListRead = useCallback((conversationId: number) => {
    setConversations((current) =>
      current.map((row) => (row.id === conversationId ? { ...row, unreadCount: 0 } : row))
    );
  }, []);
  const { cases, error: casesError, reload: reloadCases } = useConversationCases(selectedId);
  const [openingCase, setOpeningCase] = useState(false);
  const inboxNames = useMemo(
    () => new Map(inboxes.map((inbox) => [inbox.id, inbox.name])),
    [inboxes]
  );
  const selected = useMemo(
    () => conversations.find((row) => row.id === selectedId) ?? selectedSnapshot,
    [conversations, selectedId, selectedSnapshot]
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

  const notifyBlocked =
    sendEnabled === false
      ? "O envio está desligado neste ambiente."
      : selected && !selected.canReply
        ? "Passaram 24 horas da última mensagem do cliente: o WhatsApp só aceita modelo aprovado."
        : null;

  function changeFilter(apply: () => void) {
    apply();
    setPages(1);
  }

  const notice =
    configured === false
      ? (configMessage ??
        "Chatwoot não configurado neste ambiente. Defina CHATWOOT_API_TOKEN no Convex.")
      : configMessage;

  return (
    <div className="flex h-full min-h-0 overflow-hidden bg-white">
      <aside
        className={cn(
          "flex min-h-0 w-full flex-col border-r border-[#dfe5ee] bg-white md:w-[320px] md:shrink-0 min-[90rem]:w-[360px] 2xl:w-[400px]",
          selected && "max-md:hidden"
        )}
      >
        <div className="flex h-[60px] shrink-0 items-center justify-between gap-3 px-4">
          <h1 className="text-[22px] font-bold tracking-tight text-slate-900">Conversas</h1>
          {inboxes.length === 1 ? (
            <span
              title={inboxes[0].name}
              className="truncate rounded-full bg-[#f0f3f8] px-3 py-1.5 text-[13px] font-medium text-slate-700"
            >
              {inboxes[0].name}
            </span>
          ) : inboxes.length > 1 ? (
            <Select
              value={inboxFilter}
              onValueChange={(value) => changeFilter(() => setInboxFilter(value))}
            >
              <SelectTrigger
                aria-label="Linha"
                className="h-8 w-auto max-w-[200px] gap-1 rounded-full border-0 bg-[#f0f3f8] px-3 text-[13px] font-medium text-slate-700 shadow-none"
              >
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
          ) : null}
        </div>
        <div className="shrink-0 space-y-2.5 px-3 pb-2.5">
          <form
            role="search"
            className="relative"
            onSubmit={(event) => {
              event.preventDefault();
              changeFilter(() => setSearch(searchDraft));
            }}
          >
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-slate-500" />
            <Input
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              placeholder="Buscar nome ou telefone"
              aria-label="Buscar nome ou telefone"
              className="h-9 rounded-lg border-0 bg-[#f0f3f8] pr-9 pl-11 shadow-none focus-visible:bg-white focus-visible:ring-2 focus-visible:ring-primary/30"
            />
            {searchDraft || search ? (
              <button
                type="button"
                aria-label="Limpar busca"
                className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-slate-500 hover:bg-slate-200"
                onClick={() => {
                  setSearchDraft("");
                  changeFilter(() => setSearch(""));
                }}
              >
                <X className="size-4" />
              </button>
            ) : null}
          </form>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Status">
            {STATUS_CHIPS.map((chip) => (
              <button
                key={chip.value}
                type="button"
                aria-pressed={statusFilter === chip.value}
                onClick={() => changeFilter(() => setStatusFilter(chip.value))}
                className={cn(
                  "shrink-0 rounded-full px-2 py-1 text-[12.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                  statusFilter === chip.value
                    ? "bg-primary/12 text-primary"
                    : "bg-[#f0f3f8] text-slate-600 hover:bg-[#e6ebf3]"
                )}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>
        <MetricsStrip metrics={metrics} />
        {notice ? (
          <p
            className={cn(
              "shrink-0 px-4 py-2.5 text-[13px]",
              configured === false ? "bg-amber-50 text-amber-950" : "bg-rose-50 text-rose-900"
            )}
          >
            {notice}
          </p>
        ) : null}
        <div className="min-h-0 flex-1 overflow-auto">
          <ConversationList
            conversations={conversations}
            selectedId={selectedId}
            loading={loadingList}
            onSelect={setSelectedSnapshot}
            inboxNames={inboxNames}
            showInbox={inboxFilter === "all" && inboxes.length > 1}
            hasMore={hasMore}
            onLoadMore={() => setPages((current) => current + 1)}
          />
        </div>
      </aside>

      <main className={cn("relative flex min-w-0 flex-1", !selected && "max-md:hidden")}>
        <div className="min-w-0 flex-1">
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
              contactOpen={contactOpen}
              onToggleContact={() => setContactChoice(!contactOpen)}
              onBack={() => setSelectedSnapshot(null)}
              protocol={cases?.current?.protocol ?? null}
              onOpenCase={
                canWrite && cases && !cases.current ? () => setOpeningCase(true) : undefined
              }
            />
          ) : (
            <InboxWelcome metrics={metrics} />
          )}
        </div>
        {selected && contactOpen ? (
          <div className="absolute inset-y-0 right-0 z-20 w-full max-w-full border-l border-[#dfe5ee] shadow-xl sm:w-[380px] min-[90rem]:static min-[90rem]:w-[360px] min-[90rem]:shrink-0 min-[90rem]:shadow-none">
            <ContextPanel
              key={`contexto-${selected.id}`}
              conversation={selected}
              canWrite={canWrite}
              sendEnabled={sendEnabled === true}
              onClose={() => setContactChoice(false)}
              caseSection={
                <ConversationCase
                  key={`atendimento-${selected.id}`}
                  cases={cases}
                  error={casesError}
                  canWrite={canWrite}
                  notifyBlocked={notifyBlocked}
                  onOpenCase={() => setOpeningCase(true)}
                  onChanged={reloadCases}
                />
              }
            />
          </div>
        ) : null}
        {selected && openingCase ? (
          <OpenCaseDialog
            key={`abrir-${selected.id}`}
            conversationId={selected.id}
            contactName={selected.sender.name ?? selected.sender.phoneNumber ?? "Sem nome"}
            notifyBlocked={notifyBlocked}
            onOpened={() => {
              reloadCases();
              setContactChoice(true);
            }}
            onClose={() => setOpeningCase(false)}
          />
        ) : null}
      </main>
    </div>
  );
}
