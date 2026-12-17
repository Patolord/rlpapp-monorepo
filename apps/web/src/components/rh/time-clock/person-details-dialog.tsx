import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useEffect, useState } from "react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getErrorMessage } from "@/lib/errors";

export type PersonDetails = {
  userId: Id<"users">;
  name: string;
  /** "YYYY-MM-DD". */
  admissionDate: string | null;
  jobTitle: string | null;
  admissionFromPayroll: boolean;
  jobTitleFromPayroll: boolean;
};

/**
 * Admissão e cargo de quem bate ponto, para o espelho. O que vem do cadastro
 * da folha (mesmo CPF) aparece preenchido; salvar aqui grava no ponto.
 */
export function PersonDetailsDialog({
  person,
  onClose,
}: {
  person: PersonDetails | null;
  onClose: () => void;
}) {
  const save = useMutation(api.timeClockSheet.setPersonDetails);
  const [admissionDate, setAdmissionDate] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setAdmissionDate(person?.admissionDate ?? "");
    setJobTitle(person?.jobTitle ?? "");
  }, [person?.userId, person?.admissionDate, person?.jobTitle]);

  async function submit() {
    if (!person) return;
    setSaving(true);
    try {
      await save({
        userId: person.userId,
        admissionDate: admissionDate || null,
        jobTitle: jobTitle.trim() || null,
      });
      toast.success(`Admissão e cargo de ${person.name} salvos`);
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao salvar"));
    } finally {
      setSaving(false);
    }
  }

  const fromPayroll = person?.admissionFromPayroll || person?.jobTitleFromPayroll;

  return (
    <Dialog open={person !== null} onOpenChange={(open) => (!open && !saving ? onClose() : undefined)}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Dados de {person?.name}</DialogTitle>
          <DialogDescription>
            Vão no espelho de ponto (Portaria 671, art. 84).
            {fromPayroll ? " O que está preenchido veio do cadastro da folha com o mesmo CPF." : ""}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="person-admission">Data de admissão</Label>
            <Input
              id="person-admission"
              type="date"
              disabled={saving}
              value={admissionDate}
              onChange={(event) => setAdmissionDate(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="person-job-title">Cargo ou função</Label>
            <Input
              id="person-job-title"
              maxLength={120}
              disabled={saving}
              value={jobTitle}
              onChange={(event) => setJobTitle(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={saving}>
              Salvar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
