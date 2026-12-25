import { api } from "@rlpapp/backend/convex/_generated/api";
import { useMutation } from "convex/react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { runWithToast } from "@/lib/errors";

import { parseBalanceCents } from "./cash";

/** O saldo do banco, ponto de partida da previsão. */
export function BalanceDialog({ today, onClose }: { today: string; onClose: () => void }) {
  const save = useMutation(api.cashflow.saveBalance);
  const [amount, setAmount] = useState("");
  const [day, setDay] = useState(today);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const balanceCents = parseBalanceCents(amount);
    if (balanceCents === null) {
      toast.error("Informe o saldo, como 85.000,00");
      return;
    }
    setSaving(true);
    const saved = await runWithToast(
      () => save({ day, balanceCents }),
      "Saldo atualizado",
      "Não foi possível salvar o saldo"
    );
    setSaving(false);
    if (saved) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Atualizar saldo</DialogTitle>
          <DialogDescription>
            Some todas as contas da empresa no fim do dia. O que foi pago até esse dia já conta como
            descontado.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="cash-balance">Saldo (R$)</Label>
              <Input
                id="cash-balance"
                required
                autoFocus
                placeholder="0,00"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cash-balance-day">No fim do dia</Label>
              <Input
                id="cash-balance-day"
                type="date"
                required
                max={today}
                value={day}
                onChange={(event) => setDay(event.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving}>
              Salvar saldo
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
