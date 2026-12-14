import { errorMessage } from "@rlpapp/shared/errors";
import { Loader2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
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
import {
  addressActionLabel,
  addressSavedMessage,
  normalizeAddress,
  type ObraPin,
} from "@/lib/mapa/obra-pins";

/** O pin que não acompanha o endereço: avisa antes, para o toast não prometer o que não vem. */
function pinNote(obra: ObraPin): string | null {
  if (obra.positionSource === "manual") {
    return "O pin desta obra foi marcado à mão e continua onde está.";
  }
  if (obra.positionSource === "geofence") {
    return "O pin desta obra fica no centro da cerca do ponto e continua onde está.";
  }
  return null;
}

/**
 * Diálogo de digitar o endereço da obra: o jeito principal de pôr (ou
 * corrigir) o pin. Quem grava é `onSave`; a busca da posição roda sozinha no
 * servidor depois que o endereço muda.
 */
export function ObraAddressDialog({
  obra,
  onSave,
  onClose,
}: {
  /** Obra em edição; `null` fecha o diálogo. */
  obra: ObraPin | null;
  /** Grava o endereço (`null`: obra sem endereço). */
  onSave: (obra: ObraPin, address: string | null) => Promise<unknown>;
  onClose: () => void;
}) {
  const fieldId = useId();
  const [address, setAddress] = useState("");
  const [saving, setSaving] = useState(false);
  // A obra mostrada fica até a próxima abertura, para o conteúdo não sumir
  // enquanto o diálogo fecha; cada abertura recomeça do endereço atual.
  const [shown, setShown] = useState<ObraPin | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  const open = obra !== null;
  if (open !== wasOpen) {
    setWasOpen(open);
    if (obra) {
      setShown(obra);
      setAddress(obra.address ?? "");
    }
  }

  const next = normalizeAddress(address);
  const unchanged = next === normalizeAddress(shown?.address ?? "");
  const note = shown ? pinNote(shown) : null;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!shown || unchanged) return;
    setSaving(true);
    try {
      await onSave(shown, next);
      toast.success(addressSavedMessage(shown, next));
      onClose();
    } catch (error) {
      toast.error(errorMessage(error, "Não foi possível salvar o endereço."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && !saving && onClose()}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-md">
        <form onSubmit={handleSubmit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{shown ? addressActionLabel(shown) : "Endereço"}</DialogTitle>
            <DialogDescription>{shown?.name}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor={fieldId}>Endereço da obra</Label>
            <Input
              id={fieldId}
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="Av. Paulista, 1000 - Bela Vista, São Paulo - SP"
              autoComplete="off"
              autoFocus
            />
            <p className="text-xs text-muted-foreground">
              Rua, número, bairro, cidade - UF. {note ?? "O pin é colocado sozinho."}
            </p>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving || unchanged}>
              {saving ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : null}
              Salvar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
