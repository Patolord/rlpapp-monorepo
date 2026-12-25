import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatDate } from "@rlpapp/shared";
import { EmptyState } from "@rlpapp/ui/web";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { ArrowLeft, Building2, CircleCheck, FileText, Pencil, Printer } from "lucide-react";
import { useState } from "react";

import { AuthShell } from "@/components/auth-shell";
import { ApproveDialog } from "@/components/comercial/approve-dialog";
import { PROPOSAL_STAGES, type Proposal } from "@/components/comercial/labels";
import { ProposalDocument } from "@/components/comercial/proposal-document";
import { ProposalTermsDialog } from "@/components/comercial/proposal-terms-dialog";
import { PermissionGate } from "@/components/role-area-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useCan } from "@/hooks/use-can";

export const Route = createFileRoute("/orcamentos/propostas/$takeoffId")({
  component: () => (
    <PermissionGate permissions={["contratos.read"]}>
      <AuthShell>
        <PropostaPage />
      </AuthShell>
    </PermissionGate>
  ),
});

const PRINT_STYLES = `
@media print {
  body * { visibility: hidden !important; }
  .print-root, .print-root * { visibility: visible !important; }
  .print-root { position: absolute; inset: 0 0 auto 0; border: 0; padding: 0; }
  .print-block, .print-root tr { break-inside: avoid; }
  @page { size: A4 portrait; margin: 16mm; }
}
`;

function PropostaPage() {
  const { takeoffId } = Route.useParams();
  const proposal = useQuery(api.clientProposals.get, { takeoffId: takeoffId as Id<"takeoffs"> });

  if (proposal === undefined) return <Card className="mx-auto h-96 max-w-4xl animate-pulse" />;
  if (proposal === null) {
    return (
      <Card className="mx-auto max-w-4xl">
        <EmptyState
          icon={<FileText />}
          title="Proposta não encontrada"
          description="O orçamento pode ter sido removido pelo Takeoff."
        />
      </Card>
    );
  }
  return <PropostaContent proposal={proposal} />;
}

function PropostaContent({ proposal }: { proposal: Proposal }) {
  const canEdit = useCan("contratos.write");
  // Aprovar cria a obra, então precisa das duas.
  const canApprove = useCan("obras.gestao") && canEdit;
  const canSeeItems = useCan("suprimentos.read");
  const [dialog, setDialog] = useState<"terms" | "approve" | null>(null);
  const [showQuantities, setShowQuantities] = useState(false);
  const stage = PROPOSAL_STAGES[proposal.stage];

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <style>{PRINT_STYLES}</style>
      <div className="space-y-3">
        <Button variant="ghost" size="sm" render={<Link to="/orcamentos/propostas" />}>
          <ArrowLeft />
          Propostas
        </Button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold">{proposal.site ?? proposal.name}</h1>
            <Badge variant={stage.badge}>{stage.label}</Badge>
          </div>
          <div className="flex flex-wrap gap-2">
            {canEdit && !proposal.approval ? (
              <Button variant="outline" onClick={() => setDialog("terms")}>
                <Pencil />
                Condições
              </Button>
            ) : null}
            <Button variant="outline" onClick={() => window.print()}>
              <Printer />
              Imprimir ou salvar PDF
            </Button>
            {canApprove && !proposal.approval ? (
              <Button onClick={() => setDialog("approve")}>
                <CircleCheck />
                Cliente aprovou
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {proposal.approval ? <ApprovedNotice proposal={proposal} approval={proposal.approval} /> : null}
      {proposal.termsSuggested && canEdit ? (
        <p className="text-sm text-muted-foreground">
          As condições vieram da última proposta salva. Abra “Condições” para conferir e salvar as
          desta.
        </p>
      ) : null}
      {canSeeItems ? (
        <div className="flex items-center gap-2">
          <Checkbox
            id="proposal-quantities"
            checked={showQuantities}
            onCheckedChange={setShowQuantities}
          />
          <Label htmlFor="proposal-quantities">Incluir os quantitativos, sem preço por item</Label>
        </div>
      ) : null}

      <ProposalDocument proposal={proposal} showQuantities={showQuantities} />

      {dialog === "terms" ? (
        <ProposalTermsDialog proposal={proposal} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "approve" ? (
        <ApproveDialog proposal={proposal} onClose={() => setDialog(null)} />
      ) : null}
    </div>
  );
}

function ApprovedNotice({
  proposal,
  approval,
}: {
  proposal: Proposal;
  approval: NonNullable<Proposal["approval"]>;
}) {
  return (
    <div className="space-y-2 rounded-lg border bg-card px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>
          Aprovada em {formatDate(approval.approvedAt)}
          {approval.approvedByName ? ` por ${approval.approvedByName}` : ""}
          {proposal.projectName ? `, na obra ${proposal.projectName}.` : "."}
        </p>
        {proposal.projectSlug ? (
          <Button
            size="sm"
            variant="outline"
            render={
              <Link
                to="/engenharia/obras/$obraSlug"
                params={{ obraSlug: proposal.projectSlug }}
              />
            }
          >
            <Building2 />
            Abrir obra
          </Button>
        ) : null}
      </div>
      {approval.budgetChanged ? (
        <p className="text-amber-800">
          O orçamento foi enviado de novo depois da aprovação. A lista de compras acompanhou; o
          contrato e o custo orçado continuam como o cliente aprovou.
        </p>
      ) : null}
    </div>
  );
}
