import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatDate } from "@rlpapp/shared/formatters";
import { EmptyState } from "@rlpapp/ui/web";
import { useMutation } from "convex/react";
import { Link2, Search } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  LINK_STATE_LABELS,
  LINK_STATE_VARIANT,
  searchCustomerLinks,
  type CustomerLinkRow,
} from "@/lib/engenharia/customer-page";
import { shortDateTime } from "@/lib/engenharia/service-orders";
import { runWithToast } from "@/lib/errors";

export function CustomerLinksTable({
  links,
  canWrite,
  onSend,
}: {
  links: CustomerLinkRow[];
  canWrite: boolean;
  onSend: (linkId: Id<"customerLinks">) => void;
}) {
  const extend = useMutation(api.customerLinks.extend);
  const revoke = useMutation(api.customerLinks.revoke);
  const [search, setSearch] = useState("");
  const [showRevoked, setShowRevoked] = useState(false);

  const revoked = links.filter((link) => link.state === "revoked").length;
  const shown = searchCustomerLinks(links, search).filter(
    (link) => showRevoked || link.state !== "revoked"
  );

  function handleRevoke(link: CustomerLinkRow) {
    if (
      !window.confirm(
        `Desativar o link de ${link.label}? A página para de abrir na hora. Para voltar, é preciso criar outro link.`
      )
    ) {
      return;
    }
    void runWithToast(
      () => revoke({ linkId: link._id }),
      "Link desativado",
      "Não foi possível desativar o link"
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar cliente, local ou pessoa"
            aria-label="Buscar link"
            className="pl-8"
          />
        </div>
        {revoked > 0 ? (
          <Button variant="ghost" size="sm" onClick={() => setShowRevoked((show) => !show)}>
            {showRevoked ? "Esconder os desativados" : `Mostrar os desativados (${revoked})`}
          </Button>
        ) : null}
      </div>
      {shown.length === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={<Link2 />}
            title={search.trim() ? "Nenhum link com essa busca" : "Nenhum link ainda"}
            description={
              search.trim()
                ? "Tente outro cliente, local ou pessoa."
                : "Crie um link e mande para o síndico ou o responsável do cliente."
            }
          />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cliente</TableHead>
                <TableHead>Para quem</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead>Vale até</TableHead>
                <TableHead>Última abertura</TableHead>
                {canWrite ? <TableHead /> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((link) => (
                <TableRow key={link._id}>
                  <TableCell>
                    <span className="block font-medium">{link.customerName}</span>
                    <span className="block text-muted-foreground">
                      {link.siteName ? `Só ${link.siteName}` : "Todos os locais"}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="block">{link.label}</span>
                    <span className="block text-muted-foreground">
                      Criado por {link.createdByName}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={LINK_STATE_VARIANT[link.state]}>
                      {LINK_STATE_LABELS[link.state]}
                    </Badge>
                  </TableCell>
                  <TableCell className="tabular-nums">{formatDate(link.expiresAt)}</TableCell>
                  <TableCell className="tabular-nums">
                    {link.lastOpenedAt ? shortDateTime(link.lastOpenedAt) : "Ainda não abriu"}
                  </TableCell>
                  {canWrite ? (
                    <TableCell>
                      <div className="flex justify-end gap-2">
                        {link.token ? (
                          <Button size="sm" variant="outline" onClick={() => onSend(link._id)}>
                            Enviar
                          </Button>
                        ) : null}
                        {link.state === "revoked" ? null : (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                void runWithToast(
                                  () => extend({ linkId: link._id, months: 12 }),
                                  "O link vale por mais 12 meses, a partir de hoje",
                                  "Não foi possível renovar o link"
                                )
                              }
                            >
                              Renovar
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => handleRevoke(link)}>
                              Desativar
                            </Button>
                          </>
                        )}
                      </div>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
