import { api } from "@rlpapp/backend/convex/_generated/api";
import { PROJECT_STATUS_LABELS } from "@rlpapp/shared/whatsapp/labels";
import { Link } from "@tanstack/react-router";
import { useAction, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { Building2, Link2Off, Pencil, Search, UserRoundPlus, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";

import { CustomerSearch } from "@/components/backoffice/clientes/customer-search";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCan } from "@/hooks/use-can";
import { getErrorMessage, runWithToast } from "@/lib/errors";
import { OBRA_DETAIL_PATH, obraDetailParams } from "@/lib/engenharia/obra-paths";

import { ContactAvatar } from "./contact-avatar";
import { ContactEditor, type ContactEditorMode } from "./contact-editor";
import { DirectSwitch } from "./direct-switch";
import { ConversationBudgets } from "./conversation-budgets";
import { ProjectDossier } from "./project-dossier";

type Conversation = FunctionReturnType<
  typeof api.whatsapp.listAccountConversations
>["conversations"][number];
type Context = FunctionReturnType<typeof api.whatsapp.getContext> | undefined;

export function ContextPanel({
  conversation,
  canWrite,
  sendEnabled,
  onClose,
  caseSection,
}: {
  conversation: Conversation;
  canWrite: boolean;
  sendEnabled: boolean;
  onClose: () => void;
  caseSection: ReactNode;
}) {
  const canEditContacts = useCan("cadastros.write") && canWrite;
  const canEditChatwoot = useCan("atendimentos.contatos") && sendEnabled;
  const canSeeBudgets = useCan("orcamentos.quadro.read");
  const [editor, setEditor] = useState<ContactEditorMode | null>(null);
  const [busy, setBusy] = useState(false);
  const linkConversation = useAction(api.whatsapp.link);
  const unlinkConversation = useAction(api.whatsapp.unlink);
  const getContext = useAction(api.whatsapp.getContext);
  const [context, setContext] = useState<Context>();
  const [contextError, setContextError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const chatwootConversationId = conversation.id;

  // A action confirma a linha no Chatwoot. Atualiza ao vincular e enquanto o painel estiver aberto.
  useEffect(() => {
    if (editor) return;
    let cancelled = false;
    let timer: number;
    async function refresh() {
      try {
        if (document.visibilityState === "hidden") return;
        const data = await getContext({ chatwootConversationId });
        if (cancelled) return;
        setContext(data);
        setContextError(null);
      } catch (error) {
        if (cancelled) return;
        setContext(undefined);
        setContextError(getErrorMessage(error, "Não foi possível consultar os dados da conversa."));
      } finally {
        if (!cancelled) timer = window.setTimeout(refresh, 30_000);
      }
    }
    void refresh();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [chatwootConversationId, editor, getContext, revision]);

  const canSeeProjects = context?.access.projects ?? false;
  const obras = useQuery(
    api.whatsapp.searchObras,
    canSeeProjects && search.trim().length >= 2 ? { search } : "skip"
  );

  const linkedProjectId = context?.link?.projectId ?? null;
  const options = useMemo(() => {
    const fromCustomer = context?.projects ?? [];
    const extra = (obras ?? []).filter(
      (obra) => !fromCustomer.some((item) => item._id === obra._id)
    );
    return [...fromCustomer, ...extra].filter((obra) => obra._id !== linkedProjectId);
  }, [context?.projects, linkedProjectId, obras]);

  function refreshPanel() {
    setEditor(null);
    setRevision((value) => value + 1);
  }

  async function changeLink(
    fields: Omit<FunctionArgs<typeof api.whatsapp.link>, "chatwootConversationId"> | null,
    message: string
  ) {
    if (busy) return false;
    setBusy(true);
    const ok = await runWithToast(
      () =>
        fields
          ? linkConversation({ chatwootConversationId, ...fields })
          : unlinkConversation({ chatwootConversationId }),
      message,
      "Não foi possível alterar o vínculo."
    );
    setBusy(false);
    if (ok) {
      refreshPanel();
      setSearch("");
    }
    return ok;
  }

  const sender = context?.sender ?? conversation.sender;
  const link = context?.link;
  const customerOnly = !linkedProjectId && !link?.budgetCardId;
  const visibleCustomerId = context?.access.customerDetails ? context.customer?._id : undefined;
  const contactForm =
    context && editor ? (
      <ContactEditor
        key={editor}
        mode={editor}
        context={context}
        conversationId={conversation.id}
        onCancel={() => setEditor(null)}
        onSaved={refreshPanel}
      />
    ) : null;
  const history = context?.history ?? null;
  const customer = context?.customer ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#f0f3f8]">
      <header className="flex h-[60px] shrink-0 items-center gap-3 border-b border-[#dfe5ee] px-3">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Fechar dados do contato"
          onClick={onClose}
        >
          <X />
        </Button>
        <h2 className="text-base font-medium text-slate-900">Dados do contato</h2>
      </header>
      <div className="min-h-0 flex-1 space-y-2.5 overflow-auto pb-6">
        <section className="flex flex-col items-center gap-3 bg-white px-6 py-5 text-center [overflow-wrap:anywhere]">
          <ContactAvatar
            name={sender.name}
            thumbnail={sender.thumbnail}
            seed={sender.id}
            className="size-20 text-2xl"
          />
          <div className="max-w-full space-y-0.5 text-sm text-slate-600">
            <p className="text-lg font-medium text-slate-900">{sender.name ?? "Sem nome"}</p>
            {sender.company ? <p className="font-medium">{sender.company}</p> : null}
            <p>{sender.phoneNumber ?? "Sem telefone"}</p>
            {sender.email ? <p>{sender.email}</p> : null}
          </div>
          {editor === "chatwoot" ? (
            contactForm
          ) : canEditChatwoot && context && sender.id != null ? (
            <Button
              variant="ghost"
              size="xs"
              disabled={busy || !!editor}
              onClick={() => setEditor("chatwoot")}
            >
              <Pencil /> Editar no Chatwoot
            </Button>
          ) : null}
          {canWrite && sender.id != null ? (
            <DirectSwitch
              conversationId={conversation.id}
              direct={conversation.direct}
            />
          ) : null}
        </section>

        {caseSection}

        <PanelSection title="Cliente no rlpapp">
          {contextError ? (
            <p role="alert" className="text-sm text-rose-700">
              {contextError}
            </p>
          ) : context === undefined ? (
            <p className="text-sm text-muted-foreground">Buscando cliente...</p>
          ) : customer ? (
            <div>
              <p className="font-semibold text-slate-900">{customer.name}</p>
              {!context.access.customerDetails ? (
                <p className="mt-1 text-xs text-slate-500">
                  Dados do cadastro exigem a permissão "Ver clientes e empreiteiros".
                </p>
              ) : null}
              {customer.legalName ? (
                <p className="text-xs text-slate-500">{customer.legalName}</p>
              ) : null}
              {context.access.customerDetails && (customer.phone || customer.email) ? (
                <p className="mt-1 text-sm text-slate-600">
                  {[customer.phone, customer.email].filter(Boolean).join(" · ")}
                </p>
              ) : null}
              {customer.address ? (
                <p className="text-xs text-slate-500">{customer.address}</p>
              ) : null}
              {customer.matchedContactId ? (
                <div className="mt-3 border-l-2 border-primary pl-3 text-sm text-slate-600 [overflow-wrap:anywhere]">
                  <p className="text-xs text-slate-500">Contato identificado pelo telefone</p>
                  <p className="font-medium text-slate-900">{customer.matchedContactName}</p>
                  {customer.matchedContactRole ? <p>{customer.matchedContactRole}</p> : null}
                  {customer.matchedContactEmail ? <p>{customer.matchedContactEmail}</p> : null}
                  <p>{customer.matchedContactPhone}</p>
                  {canEditContacts && !editor ? (
                    <Button
                      variant="link"
                      size="xs"
                      disabled={busy}
                      onClick={() => setEditor("edit")}
                    >
                      <Pencil /> Editar contato
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {context.projects.length > 0 && !editor ? (
                <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto border-t border-slate-100 pt-2">
                  {context.projects.map((obra) => (
                    <li key={obra._id} className="flex items-center justify-between gap-2 text-xs">
                      <Link
                        to={OBRA_DETAIL_PATH}
                        params={obraDetailParams(obra.slug)}
                        className="truncate font-medium text-slate-700 hover:underline"
                      >
                        {obra.name}
                        {obra.legacyNumber != null ? ` · nº ${obra.legacyNumber}` : ""}
                      </Link>
                      {obra.status ? (
                        <Badge variant="muted">
                          {PROJECT_STATUS_LABELS[obra.status] ?? obra.status}
                        </Badge>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhum cliente com este telefone.</p>
          )}
          {context && !editor && customer ? (
            <p className="text-xs text-slate-500">
              {link?.customerId
                ? "Cliente vinculado a esta conversa."
                : context.matchKind === "contact"
                  ? "Sugerido por outra conversa."
                  : "Identificado pelo telefone."}
            </p>
          ) : null}
          {editor && editor !== "chatwoot" ? contactForm : null}
          {context && canWrite && !editor ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1 empty:hidden">
                {customer && !link?.customerId && context.access.customerDetails ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void changeLink({ customerId: customer._id }, "Cliente vinculado.")
                    }
                  >
                    Vincular cliente
                  </Button>
                ) : null}
                {customer && !customer.matchedContactId && canEditContacts && sender.phoneNumber ? (
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={busy}
                    onClick={() => setEditor("add")}
                  >
                    <UserRoundPlus /> Cadastrar contato
                  </Button>
                ) : null}
                {link?.customerId && customerOnly ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void changeLink(null, "Vínculo com o cliente removido.")}
                  >
                    <Link2Off /> Desvincular cliente
                  </Button>
                ) : null}
              </div>
              {context.access.customerDetails && (customerOnly || !link?.customerId) ? (
                <>
                  <CustomerSearch
                    key={link?.customerId}
                    disabled={busy}
                    onSelect={(row) =>
                      void changeLink({ customerId: row._id }, "Cliente vinculado.")
                    }
                  />
                  {canEditContacts && sender.phoneNumber ? (
                    <Button
                      variant="link"
                      size="sm"
                      disabled={busy}
                      onClick={() => setEditor("new")}
                    >
                      <UserRoundPlus /> Novo cliente
                    </Button>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}
        </PanelSection>

        {context && canSeeBudgets ? (
          <ConversationBudgets
            context={context}
            canWrite={canWrite && !editor}
            busy={busy}
            onChange={(budgetCardId) =>
              changeLink(
                !budgetCardId && !link?.customerId && !linkedProjectId
                  ? null
                  : { budgetCardId, customerId: budgetCardId ? visibleCustomerId : undefined },
                budgetCardId ? "Orçamento vinculado." : "Orçamento desvinculado."
              )
            }
          />
        ) : null}

        <PanelSection
          title={history && !linkedProjectId ? "Obra sugerida" : "Obra vinculada"}
          action={
            canWrite && !editor && linkedProjectId ? (
              <Button
                variant="ghost"
                size="sm"
                className="-my-1"
                disabled={busy}
                onClick={() =>
                  void changeLink(
                    link?.customerId || link?.budgetCardId ? { projectId: null } : null,
                    "Obra desvinculada."
                  )
                }
              >
                <Link2Off />
                Desvincular
              </Button>
            ) : null
          }
        >
          {!context ? null : !canSeeProjects ? (
            <p className="text-sm text-muted-foreground">
              Obras e vínculo exigem a permissão "Ver obras".
            </p>
          ) : history ? (
            <Link
              to={OBRA_DETAIL_PATH}
              params={obraDetailParams(history.project.slug)}
              className="-mx-2 block rounded-lg px-2 py-1.5 hover:bg-[#f4f6fa]"
            >
              <p className="flex items-center gap-2 font-semibold text-slate-900">
                <Building2 className="size-4 text-slate-400" />
                {history.project.name}
              </p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {history.project.legacyNumber != null ? (
                  <Badge variant="muted">nº {history.project.legacyNumber}</Badge>
                ) : null}
                {history.project.status ? (
                  <Badge variant="info">
                    {PROJECT_STATUS_LABELS[history.project.status] ?? history.project.status}
                  </Badge>
                ) : null}
              </div>
              {history.project.address ? (
                <p className="mt-1 text-xs text-slate-500">{history.project.address}</p>
              ) : null}
              <p className="mt-1.5 text-[11px] text-slate-500">{linkOrigin(context)}</p>
            </Link>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhuma obra vinculada a esta conversa.</p>
          )}

          {canWrite && !editor && canSeeProjects ? (
            <div className="space-y-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-slate-400" />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Buscar obra para vincular"
                  className="h-9 rounded-lg border-0 bg-[#f0f3f8] pl-8 shadow-none focus-visible:bg-white focus-visible:ring-2 focus-visible:ring-primary/30"
                />
              </div>
              {options.length > 0 ? (
                <ul className="max-h-40 space-y-1 overflow-auto">
                  {options.map((obra) => (
                    <li key={obra._id}>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void changeLink(
                            { projectId: obra._id, customerId: visibleCustomerId },
                            "Obra vinculada à conversa."
                          )
                        }
                        className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-[#f4f6fa]"
                      >
                        <span className="font-medium">{obra.name}</span>
                        {obra.legacyNumber != null ? (
                          <span className="text-slate-400"> · nº {obra.legacyNumber}</span>
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : search.trim().length >= 2 ? (
                <p className="text-xs text-muted-foreground">Nenhuma obra encontrada.</p>
              ) : null}
            </div>
          ) : null}
        </PanelSection>

        {history ? <ProjectDossier history={history} /> : null}
      </div>
    </div>
  );
}

function PanelSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2 bg-white px-6 py-4 [overflow-wrap:anywhere]">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm text-slate-500">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function linkOrigin(context: Context) {
  if (context?.link?.projectId) return "Vinculada a esta conversa.";
  if (context?.matchKind === "contact")
    return "Sugerida: vinculada em outra conversa deste contato.";
  return "Sugerida: única obra do cliente encontrado pelo telefone.";
}
