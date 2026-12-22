import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { Loader2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { runWithToast } from "@/lib/errors";

/** Escolhe alguém da equipe. `needsEmail`: só quem tem email no cadastro. */
export function PersonSelect({
  id,
  value,
  onChange,
  exclude,
  needsEmail = false,
}: {
  id: string;
  value: Id<"users"> | null;
  onChange: (userId: Id<"users">) => void;
  exclude?: Id<"users">;
  needsEmail?: boolean;
}) {
  const people = useQuery(api.whatsappCases.assignees, {});
  const options = (people ?? []).filter(
    (person) => person._id !== exclude && (!needsEmail || person.hasEmail)
  );
  return (
    <Select
      value={value ?? ""}
      disabled={!people}
      onValueChange={(next) => next && onChange(next as Id<"users">)}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder="Escolha a pessoa">
          {people?.find((person) => person._id === value)?.name}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((person) => (
          <SelectItem key={person._id} value={person._id}>
            {person.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Escolha com explicação. `blocked` diz por que não dá agora. */
export function CheckField({
  id,
  title,
  checked,
  onChange,
  label,
  blocked,
}: {
  id: string;
  title: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  blocked: string | null;
}) {
  return (
    <div className="flex items-start gap-2.5 rounded-md border px-3 py-2.5">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={checked && !blocked}
        disabled={blocked !== null}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <div className="space-y-0.5">
        <Label htmlFor={id}>{title}</Label>
        <p className="text-xs text-muted-foreground">{blocked ?? label}</p>
      </div>
    </div>
  );
}

/** Dialog de uma ação: título, campos e um botão que salva e fecha. */
export function CaseDialog({
  title,
  description,
  action,
  ready,
  success,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  description?: string;
  action: string;
  ready: boolean;
  success: string;
  /** Devolve um aviso quando a mudança valeu mas a mensagem ao cliente não saiu. */
  onSubmit: () => Promise<string | null | void>;
  onClose: () => void;
  children: ReactNode;
}) {
  const [saving, setSaving] = useState(false);

  async function submit() {
    if (saving || !ready) return;
    setSaving(true);
    let warning: string | null = null;
    const ok = await runWithToast(
      async () => {
        warning = (await onSubmit()) ?? null;
      },
      success,
      "Não foi possível salvar o atendimento"
    );
    setSaving(false);
    if (warning) toast.warning(warning);
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {children}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Voltar
            </Button>
            <Button type="submit" disabled={saving || !ready}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              {action}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
