import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { Loader2 } from "lucide-react";
import { useState } from "react";

import { CustomerPicker, type PickedCustomer } from "@/components/ordens-servico/customer-picker";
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
import type { SiteRow } from "@/lib/engenharia/sites";
import { runWithToast } from "@/lib/errors";

/**
 * Cadastra um local ou, com `site`, corrige o que existe. Com `customer`, o
 * local novo já é desse cliente.
 */
export function SiteFormDialog({
  site,
  customer: initialCustomer = null,
  onSaved,
  onClose,
}: {
  site?: SiteRow;
  customer?: PickedCustomer | null;
  onSaved?: (siteId: Id<"maintenanceSites">) => void;
  onClose: () => void;
}) {
  const [customer, setCustomer] = useState<PickedCustomer | null>(initialCustomer);
  const [name, setName] = useState(site?.name ?? "");
  const [address, setAddress] = useState(site?.address ?? "");
  const [notes, setNotes] = useState(site?.notes ?? "");
  const [saving, setSaving] = useState(false);
  const create = useMutation(api.maintenanceSites.create);
  const update = useMutation(api.maintenanceSites.update);

  async function handleSave() {
    let savedId = site?._id;
    setSaving(true);
    const ok = await runWithToast(
      async () => {
        if (site) await update({ siteId: site._id, name, address, notes });
        else if (customer) {
          savedId = await create({ customerId: customer._id, name, address, notes });
        }
      },
      site ? "Local atualizado" : "Local cadastrado",
      "Não foi possível salvar o local"
    );
    setSaving(false);
    if (!ok) return;
    if (savedId) onSaved?.(savedId);
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{site ? "Editar local" : "Novo local"}</DialogTitle>
          <DialogDescription>
            {site
              ? "O nome e o endereço novos vão para as preventivas e as visitas já agendadas."
              : "O prédio, a loja ou o andar que recebe as visitas de manutenção."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            // Este diálogo também abre por cima de outros formulários, que o
            // React avisaria do envio.
            event.stopPropagation();
            void handleSave();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="site-customer">Cliente</Label>
            {site || initialCustomer ? (
              <p id="site-customer" className="text-sm font-medium">
                {site?.customerName ?? initialCustomer?.name}
              </p>
            ) : (
              <CustomerPicker
                id="site-customer"
                value={customer}
                onChange={(next) => {
                  setCustomer(next);
                  setName(next?.name ?? "");
                  setAddress(next?.address ?? "");
                }}
              />
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="site-name">Nome do local</Label>
            <Input
              id="site-name"
              value={name}
              placeholder="Ex.: Torre B, Loja 3, Matriz"
              maxLength={120}
              required
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="site-address">Endereço</Label>
            <Input
              id="site-address"
              value={address}
              maxLength={200}
              onChange={(event) => setAddress(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="site-notes">Orientações para o técnico (opcional)</Label>
            <Textarea
              id="site-notes"
              value={notes}
              placeholder="Portaria, horário, com quem falar, onde ficam as máquinas"
              rows={3}
              maxLength={1000}
              onChange={(event) => setNotes(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Aparecem no celular do técnico. O cliente não vê.
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Voltar
            </Button>
            <Button type="submit" disabled={saving || !name.trim() || (!site && !customer)}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              {site ? "Salvar" : "Cadastrar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
