import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatDate } from "@rlpapp/shared";
import { Link } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { Building2, Loader2, Undo2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getErrorMessage } from "@/lib/errors";

import type { Proposal } from "./labels";

/** Quem aprovou, a obra que nasceu e, enquanto dá, como desfazer. */
export function ApprovedNotice({
  proposal,
  approval,
  canUndo,
}: {
  proposal: Proposal;
  approval: NonNullable<Proposal["approval"]>;
  canUndo: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="space-y-2 rounded-lg border bg-card px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>
          Aprovada em {formatDate(approval.approvedAt)}
          {approval.approvedByName ? ` por ${approval.approvedByName}` : ""}
          {proposal.projectName ? `, na obra ${proposal.projectName}.` : "."}
        </p>
        <div className="flex flex-wrap gap-2">
          {canUndo && !approval.undoBlocker ? (
            <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
              <Undo2 />
              Desfazer aprovação
            </Button>
          ) : null}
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
      </div>
      {canUndo && approval.undoBlocker ? (
        <p className="text-muted-foreground">
          Não dá mais para desfazer a aprovação. {approval.undoBlocker}.
        </p>
      ) : null}
      {approval.budgetChanged ? (
        <p className="text-amber-800">
          O orçamento foi enviado de novo depois da aprovação. A lista de compras acompanhou; o
          contrato e o custo orçado continuam como o cliente aprovou.
        </p>
      ) : null}
      {confirming ? (
        <UndoDialog proposal={proposal} approval={approval} onClose={() => setConfirming(false)} />
      ) : null}
    </div>
  );
}

function UndoDialog({
  proposal,
  approval,
  onClose,
}: {
  proposal: Proposal;
  approval: NonNullable<Proposal["approval"]>;
  onClose: () => void;
}) {
  const undo = useMutation(api.clientProposals.undoApprove);
  const [saving, setSaving] = useState(false);

  async function handleUndo() {
    setSaving(true);
    try {
      await undo({ takeoffId: proposal.takeoffId });
      toast.success("Aprovação desfeita: a proposta voltou a aguardar o cliente");
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível desfazer a aprovação"));
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Desfazer a aprovação?</DialogTitle>
          <DialogDescription>
            A proposta volta a aguardar o cliente, e a Compras é avisada.
          </DialogDescription>
        </DialogHeader>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {approval.createdProject ? (
            <li>A obra {proposal.projectName} é arquivada, e o número dela fica livre.</li>
          ) : (
            <li>A obra {proposal.projectName} continua, sem este orçamento.</li>
          )}
          {approval.contractId ? <li>O contrato criado na aprovação é excluído.</li> : null}
          <li>O custo orçado e a lista de compras desta proposta saem da obra.</li>
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button variant="destructive" onClick={() => void handleUndo()} disabled={saving}>
            {saving ? <Loader2 className="animate-spin" /> : null}
            Desfazer aprovação
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
