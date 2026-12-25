import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useState } from "react";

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
import { Textarea } from "@/components/ui/textarea";
import { runWithToast } from "@/lib/errors";

/** O cliente respondeu por telefone ou mensagem, fora do link. */
export function RecordAnswerDialog({
  quoteId,
  onClose,
}: {
  quoteId: Id<"repairQuotes">;
  onClose: () => void;
}) {
  const answer = useMutation(api.repairQuotes.answer);
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleAnswer(approved: boolean) {
    setSaving(true);
    const ok = await runWithToast(
      () => answer({ quoteId, approved, name, reason: approved ? undefined : reason }),
      approved ? "Aprovado: a OS do reparo foi aberta" : "Recusa registrada",
      "Não foi possível registrar a resposta"
    );
    setSaving(false);
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>O cliente respondeu por fora</DialogTitle>
          <DialogDescription>
            Use quando a resposta veio por telefone ou mensagem. Fica registrado que foi você quem
            anotou.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="answer-name">Quem respondeu</Label>
            <Input
              id="answer-name"
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="answer-reason">Motivo, se recusou</Label>
            <Textarea
              id="answer-reason"
              rows={2}
              value={reason}
              maxLength={1000}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={saving || name.trim().length < 2}
            onClick={() => void handleAnswer(false)}
          >
            Recusou
          </Button>
          <Button
            disabled={saving || name.trim().length < 2}
            onClick={() => void handleAnswer(true)}
          >
            Aprovou
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
