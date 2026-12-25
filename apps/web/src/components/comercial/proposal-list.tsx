import { formatCurrency, formatDate } from "@rlpapp/shared";
import { EmptyState } from "@rlpapp/ui/web";
import { Link } from "@tanstack/react-router";
import { FileText } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import { PROPOSAL_STAGES, type ProposalStage, type ProposalSummary } from "./labels";

type Filter = "all" | ProposalStage;

/** Os orçamentos enviados pelo Takeoff, com o que já virou obra. */
export function ProposalList({ proposals }: { proposals: ProposalSummary[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const term = search.trim().toLocaleLowerCase("pt-BR");
  const shown = proposals.filter(
    (proposal) =>
      (filter === "all" || proposal.stage === filter) &&
      [proposal.name, proposal.client, proposal.site, proposal.proposalNumber].some((text) =>
        text?.toLocaleLowerCase("pt-BR").includes(term)
      )
  );
  const stages = Object.keys(PROPOSAL_STAGES) as ProposalStage[];
  const count = (stage: Filter) =>
    stage === "all"
      ? proposals.length
      : proposals.filter((proposal) => proposal.stage === stage).length;

  if (proposals.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<FileText />}
          title="Nenhum orçamento enviado"
          description="No Takeoff, use “Enviar para o app”. O orçamento aparece aqui pronto para virar proposta."
        />
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {(["all", ...stages] as const).map((stage) => (
          <Button
            key={stage}
            size="sm"
            variant={filter === stage ? "default" : "outline"}
            aria-pressed={filter === stage}
            onClick={() => setFilter(stage)}
          >
            {stage === "all" ? "Todas" : PROPOSAL_STAGES[stage].label}
            <span className="tabular-nums opacity-70">{count(stage)}</span>
          </Button>
        ))}
        <Input
          className="w-full sm:ml-auto sm:w-64"
          placeholder="Buscar cliente, obra ou número"
          aria-label="Buscar proposta"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <Card>
        {shown.length === 0 ? (
          <EmptyState variant="inline" description="Nenhuma proposta com esse filtro." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Proposta</TableHead>
                <TableHead>Cliente</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead>Enviada</TableHead>
                <TableHead className="text-right">Valor</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((proposal) => (
                <TableRow key={proposal.takeoffId}>
                  <TableCell>
                    <Link
                      to="/orcamentos/propostas/$takeoffId"
                      params={{ takeoffId: proposal.takeoffId }}
                      className="font-medium hover:underline"
                    >
                      {proposal.site ?? proposal.name}
                    </Link>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      {proposal.proposalNumber ? `Nº ${proposal.proposalNumber}` : "Sem número"}
                      {proposal.estimator ? ` · ${proposal.estimator}` : ""}
                    </div>
                  </TableCell>
                  <TableCell>{proposal.client ?? "—"}</TableCell>
                  <TableCell>
                    <Badge variant={PROPOSAL_STAGES[proposal.stage].badge}>
                      {PROPOSAL_STAGES[proposal.stage].label}
                    </Badge>
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {proposal.publishedAt ? formatDate(proposal.publishedAt) : "—"}
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {formatCurrency(proposal.totalCents)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
