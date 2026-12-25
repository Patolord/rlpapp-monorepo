import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { runWithToast } from "@/lib/errors";

export type ProjectToHandOver = {
  _id: Id<"projects">;
  name: string;
  address: string | null;
  customer: PickedCustomer | null;
};

const NEW_SITE = "new";

/** Entrega a obra para a manutenção: num local novo ou num que o cliente já tem. */
export function HandOverDialog({
  project,
  onClose,
}: {
  project: ProjectToHandOver;
  onClose: () => void;
}) {
  const [customer, setCustomer] = useState<PickedCustomer | null>(project.customer);
  const [chosen, setChosen] = useState<string>(NEW_SITE);
  const [name, setName] = useState(project.name);
  const [address, setAddress] = useState(project.address ?? "");
  const [saving, setSaving] = useState(false);
  const sites = useQuery(
    api.maintenanceSites.listOptions,
    customer ? { customerId: customer._id } : "skip"
  );
  const handOver = useMutation(api.maintenanceSites.handOver);
  const site = sites?.find((option) => option._id === chosen);

  async function handleSave() {
    if (!customer) return;
    setSaving(true);
    const ok = await runWithToast(
      () =>
        handOver({
          projectId: project._id,
          customerId: customer._id,
          ...(site ? { siteId: site._id } : { name, address }),
        }),
      "Obra entregue para manutenção",
      "Não foi possível entregar a obra"
    );
    setSaving(false);
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Entregar para manutenção</DialogTitle>
          <DialogDescription>
            {project.name}: a obra continua como está, com custos e contratos. A manutenção ganha o
            local, já com as máquinas instaladas.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSave();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="hand-over-customer">Cliente da manutenção</Label>
            <CustomerPicker
              id="hand-over-customer"
              value={customer}
              onChange={(next) => {
                setCustomer(next);
                setChosen(NEW_SITE);
              }}
            />
            <p className="text-xs text-muted-foreground">
              Quem recebe as visitas. Se a obra foi contratada pela construtora, troque pelo
              condomínio.
            </p>
          </div>
          {sites && sites.length > 0 ? (
            <div className="space-y-2">
              <Label htmlFor="hand-over-site">Local</Label>
              <Select value={site?._id ?? NEW_SITE} onValueChange={setChosen}>
                <SelectTrigger id="hand-over-site">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NEW_SITE}>Criar um local novo</SelectItem>
                  {sites.map((option) => (
                    <SelectItem key={option._id} value={option._id}>
                      {option.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {site ? (
                <p className="text-xs text-muted-foreground">
                  {site.address ?? "Sem endereço"}. As visitas já feitas lá continuam.
                </p>
              ) : null}
            </div>
          ) : null}
          {site ? null : (
            <>
              <div className="space-y-2">
                <Label htmlFor="hand-over-name">Nome do local</Label>
                <Input
                  id="hand-over-name"
                  value={name}
                  maxLength={120}
                  required
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="hand-over-address">Endereço</Label>
                <Input
                  id="hand-over-address"
                  value={address}
                  maxLength={200}
                  onChange={(event) => setAddress(event.target.value)}
                />
              </div>
            </>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Voltar
            </Button>
            <Button type="submit" disabled={saving || !customer || sites === undefined}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              Entregar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
