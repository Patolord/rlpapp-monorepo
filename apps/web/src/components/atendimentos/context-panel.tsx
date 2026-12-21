import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatCurrency, formatDate } from "@rlpapp/shared";
import {
  CONTRACT_DIRECTION_LABELS,
  INVENTORY_REQUEST_STATUS_LABELS,
  MEDICAO_STATUS_LABELS,
  PROJECT_STATUS_LABELS,
  TAKEOFF_STATUS_LABELS,
} from "@rlpapp/shared/whatsapp/labels";
import { Link } from "@tanstack/react-router";
import { useAction, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Building2, Link2Off, Search, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getErrorMessage } from "@/lib/errors";
import { OBRA_DETAIL_PATH, obraDetailParams } from "@/lib/engenharia/obra-paths";

import { ContactAvatar } from "./contact-avatar";

type Conversation = FunctionReturnType<
  typeof api.whatsapp.listAccountConversations
>["conversations"][number];
type Context = FunctionReturnType<typeof api.whatsapp.getContext> | undefined;

export function ContextPanel({
  conversation,
  canWrite,
  onClose,
}: {
  conversation: Conversation;
  canWrite: boolean;
  onClose: () => void;
}) {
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
  }, [chatwootConversationId, getContext, revision]);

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

  async function bindProject(projectId: Id<"projects">) {
    try {
      await linkConversation({
        chatwootConversationId,
        customerId: context?.customer?._id,
        projectId,
      });
      setRevision((value) => value + 1);
      toast.success("Obra vinculada à conversa.");
      setSearch("");
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível vincular a obra."));
    }
  }

  async function unbind() {
    try {
      await unlinkConversation({ chatwootConversationId });
      setRevision((value) => value + 1);
      toast.success("Vínculo removido: o cliente volta a ser identificado pelo telefone.");
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível desvincular."));
    }
  }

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
        <section className="flex flex-col items-center bg-white px-6 pt-7 pb-5 text-center">
          <ContactAvatar
            name={conversation.sender.name}
            thumbnail={conversation.sender.thumbnail}
            seed={conversation.sender.id}
            className="size-[120px] text-[40px]"
          />
          <p className="mt-4 text-xl text-slate-900">
            {conversation.sender.name ?? conversation.sender.phoneNumber ?? "Sem nome"}
          </p>
          <p className="mt-0.5 text-[15px] text-slate-500">
            {conversation.sender.phoneNumber ?? "Sem telefone"}
          </p>
        </section>

        <PanelSection title="Cliente no rlpapp">
          {contextError ? (
            <p role="alert" className="text-sm text-rose-700">{contextError}</p>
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
              {context.access.customerDetails ? (
                <p className="mt-1 text-sm text-slate-600">
                  {[customer.phone, customer.email].filter(Boolean).join(" · ") ||
                    "Sem telefone/e-mail no cadastro"}
                </p>
              ) : null}
              {customer.address ? <p className="text-xs text-slate-500">{customer.address}</p> : null}
              {customer.matchedContactName ? (
                <p className="mt-1 text-xs text-slate-500">
                  Contato do cadastro: {customer.matchedContactName}
                  {customer.matchedContactPhone ? ` · ${customer.matchedContactPhone}` : ""}
                </p>
              ) : null}
              {context.projects.length > 0 ? (
                <ul className="mt-2 space-y-1 border-t border-slate-100 pt-2">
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
                        <Badge variant="muted">{PROJECT_STATUS_LABELS[obra.status] ?? obra.status}</Badge>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Nenhum cliente com este telefone.
              {context.access.projects ? " Vincule uma obra para associar o cadastro." : ""}
            </p>
          )}
        </PanelSection>

        <PanelSection
          title="Obra vinculada"
          action={
            canWrite && linkedProjectId ? (
              <Button variant="ghost" size="sm" className="-my-1" onClick={() => void unbind()}>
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

          {canWrite && canSeeProjects ? (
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
                        onClick={() => void bindProject(obra._id)}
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
    <section className="space-y-2 bg-white px-6 py-4">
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
  if (context?.matchKind === "contact") return "Sugerida: vinculada em outra conversa deste contato.";
  return "Sugerida: única obra do cliente encontrado pelo telefone.";
}

function ProjectDossier({
  history,
}: {
  history: NonNullable<NonNullable<Context>["history"]>;
}) {
  return (
    <section className="space-y-4 bg-white px-6 py-4">
      <h3 className="text-sm text-slate-500">Histórico da obra</h3>
      {history.contractTotalCents !== null || history.paidTotalCents !== null ? (
        <section className="grid grid-cols-2 gap-2">
          {history.contractTotalCents !== null ? (
            <Stat label="Contratos" value={formatCurrency(history.contractTotalCents)} />
          ) : null}
          {history.paidTotalCents !== null ? (
            <Stat label="Medições pagas" value={formatCurrency(history.paidTotalCents)} />
          ) : null}
        </section>
      ) : null}

      {history.startDate || history.endDate ? (
        <p className="text-xs text-slate-500">
          {history.startDate ? `Início ${formatDate(history.startDate)}` : "Sem início"}
          {history.endDate ? ` · Término ${formatDate(history.endDate)}` : ""}
        </p>
      ) : null}

      <DossierList
        title="Contratos"
        empty="Nenhum contrato nesta obra."
        items={history.contracts?.map((contract) => ({
          id: contract._id,
          title: contract.title,
          meta: [
            contract.contractNumber,
            contract.direction ? CONTRACT_DIRECTION_LABELS[contract.direction] : null,
            formatCurrency(contract.valueCents),
            contract.signedAt ? formatDate(contract.signedAt) : null,
          ]
            .filter(Boolean)
            .join(" · "),
        })) ?? null}
      />
      <DossierList
        title="Medições"
        empty="Nenhuma medição."
        items={history.medicoes?.map((row) => ({
          id: row._id,
          title: `Medição nº ${row.sequence}`,
          meta: [
            MEDICAO_STATUS_LABELS[row.status] ?? row.status,
            formatCurrency(row.amountCents),
            formatDate(row.referenceDate),
          ].join(" · "),
        })) ?? null}
      />
      <DossierList
        title="Orçamentos (takeoffs)"
        empty="Nenhum orçamento publicado."
        items={history.takeoffs?.map((takeoff) => ({
          id: takeoff._id,
          title: takeoff.name,
          meta: [
            takeoff.status ? TAKEOFF_STATUS_LABELS[takeoff.status] ?? takeoff.status : null,
            takeoff.totalCents != null ? formatCurrency(takeoff.totalCents) : null,
            takeoff.publishedAt ? formatDate(takeoff.publishedAt) : null,
          ]
            .filter(Boolean)
            .join(" · "),
        })) ?? null}
      />
      <DossierList
        title="Cotações recentes"
        empty="Nenhuma cotação nesta obra."
        items={history.quotes?.map((quote) => ({
          id: quote._id,
          title: quote.supplierName ?? quote.reference ?? "Proposta",
          meta: formatDate(quote.receivedAt),
        })) ?? null}
      />
      <DossierList
        title="Pedidos de material"
        empty="Nenhum pedido de obra."
        items={history.requests?.map((request) => ({
          id: request._id,
          title: INVENTORY_REQUEST_STATUS_LABELS[request.status] ?? request.status,
          meta: formatDate(request.createdAt),
        })) ?? null}
      />
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-[#f0f3f8] px-3 py-2">
      <p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-sm font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function DossierList({
  title,
  empty,
  items,
}: {
  title: string;
  empty: string;
  /** null: o usuário não tem permissão para ver esta seção. */
  items: { id: string; title: string; meta: string }[] | null;
}) {
  if (!items) return null;
  return (
    <section className="space-y-1.5">
      <p className="text-[13px] font-medium text-slate-700">{title}</p>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{empty}</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((item) => (
            <li key={item.id} className="rounded-md bg-[#f4f6fa] px-2.5 py-1.5">
              <p className="text-sm font-medium text-slate-800">{item.title}</p>
              {item.meta ? <p className="text-[11px] text-slate-500">{item.meta}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
