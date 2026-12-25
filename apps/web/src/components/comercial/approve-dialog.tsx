import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatCurrency } from "@rlpapp/shared";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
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
import {
  approvalTotals,
  initialApprovalForm,
  parseApprovalForm,
  type ApprovalForm,
} from "@/lib/comercial/approval-form";
import { getErrorMessage } from "@/lib/errors";

import { ApproveContractFields } from "./approve-contract-fields";
import { ApproveProjectFields } from "./approve-project-fields";
import { ApproveSheetsFields } from "./approve-sheets-fields";
import type { Proposal } from "./labels";

/**
 * "Cliente aprovou": confere o que o orçamento já diz e cria a obra, o
 * contrato, o custo por disciplina e a lista de compras. Monte só enquanto
 * aberto.
 */
export function ApproveDialog({ proposal, onClose }: { proposal: Proposal; onClose: () => void }) {
  const navigate = useNavigate();
  const approve = useMutation(api.clientProposals.approve);
  const [form, setForm] = useState(() =>
    initialApprovalForm({
      sheets: proposal.sheets,
      projectId: proposal.projectId,
      name: proposal.site ?? proposal.name,
      legacyNumber: proposal.suggestion.legacyNumber,
      customerId: proposal.suggestion.customerId,
    })
  );
  const [saving, setSaving] = useState(false);
  const change = (patch: Partial<ApprovalForm>) => setForm((current) => ({ ...current, ...patch }));

  const existingId = form.target === "existing" ? form.projectId : null;
  const baseContracts = useQuery(
    api.contracts.listBaseOptions,
    existingId ? { direction: "client_sale", projectId: existingId } : "skip"
  );
  const loadingContracts = existingId !== null && baseContracts === undefined;
  const hasBaseContract = (baseContracts?.length ?? 0) > 0;
  const totals = approvalTotals(form, proposal.sheets);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = parseApprovalForm(form, proposal.sheets, {
      takeoffId: proposal.takeoffId,
      hasBaseContract,
    });
    if (!parsed.ok) {
      toast.error(parsed.error);
      return;
    }
    setSaving(true);
    try {
      const result = await approve(parsed.args);
      toast.success(
        form.target === "new" ? `Obra ${form.legacyNumber} criada` : "Orçamento aprovado na obra"
      );
      void navigate({
        to: "/engenharia/obras/$obraSlug/compras",
        params: { obraSlug: result.projectSlug },
      });
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível registrar a aprovação"));
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Cliente aprovou</DialogTitle>
          <DialogDescription>
            {proposal.projectId || form.target === "existing"
              ? "Confira os dados. O custo orçado por disciplina e a lista de compras entram na obra."
              : "Confira os dados. De uma vez, o app cria a obra, o contrato, o custo orçado por disciplina e a lista de compras."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-6">
          <ApproveProjectFields form={form} change={change} proposal={proposal} />
          <ApproveSheetsFields form={form} setForm={setForm} sheets={proposal.sheets} />
          <ApproveContractFields
            form={form}
            change={change}
            baseContracts={baseContracts ?? []}
            materialsCents={totals.materialsCents}
          />
          <div className="flex items-baseline justify-between rounded-lg bg-muted px-4 py-3">
            <span className="text-sm">
              {totals.approvedCount === 1
                ? "1 disciplina aprovada"
                : `${totals.approvedCount} disciplinas aprovadas`}
            </span>
            <span className="text-lg font-bold tabular-nums">
              {totals.saleCents === null ? "Valor inválido" : formatCurrency(totals.saleCents)}
            </span>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving || loadingContracts}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              {form.target === "new" ? "Aprovar e criar obra" : "Aprovar na obra"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
