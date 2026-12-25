import { api } from "@rlpapp/backend/convex/_generated/api";
import { useMutation } from "convex/react";
import { Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { runWithToast } from "@/lib/errors";

import { TERM_FIELDS, type Proposal } from "./labels";

/** Monte só enquanto aberto: o formulário parte das condições da proposta. */
export function ProposalTermsDialog({
  proposal,
  onClose,
}: {
  proposal: Proposal;
  onClose: () => void;
}) {
  const saveTerms = useMutation(api.clientProposals.saveTerms);
  const [terms, setTerms] = useState(proposal.terms);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    const ok = await runWithToast(
      () => saveTerms({ takeoffId: proposal.takeoffId, terms }),
      "Condições salvas",
      "Não foi possível salvar as condições"
    );
    setSaving(false);
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Condições da proposta</DialogTitle>
          <DialogDescription>
            {proposal.termsSuggested
              ? "Trazidas da última proposta salva: confira antes de imprimir. "
              : ""}
            O que ficar vazio não sai na proposta.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {TERM_FIELDS.map(({ key, label, hint }) => (
              <div key={key} className="space-y-1.5">
                <Label htmlFor={`term-${key}`}>{label}</Label>
                <Textarea
                  id={`term-${key}`}
                  rows={3}
                  placeholder={hint}
                  value={terms[key] ?? ""}
                  onChange={(event) => setTerms({ ...terms, [key]: event.target.value })}
                />
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              Salvar condições
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
