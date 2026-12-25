import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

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
import { getErrorMessage } from "@/lib/errors";

const ALL_SITES = "todos";
const TERMS = [
  { value: 12, label: "12 meses" },
  { value: 6, label: "6 meses" },
  { value: 3, label: "3 meses" },
] as const;

export function NewCustomerLinkDialog({
  onCreated,
  onClose,
}: {
  onCreated: (linkId: Id<"customerLinks">) => void;
  onClose: () => void;
}) {
  const create = useMutation(api.customerLinks.create);
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [months, setMonths] = useState<(typeof TERMS)[number]["value"]>(12);
  const [saving, setSaving] = useState(false);
  const sites = useQuery(
    api.maintenanceSites.listOptions,
    customer ? { customerId: customer._id } : "skip"
  );
  // Com vários locais, quem cria escolhe: mostrar tudo tem de ser de propósito.
  const mustChoose = (sites?.length ?? 0) > 1;
  const siteItems = [
    ...(sites ?? []).map((site) => ({ value: site._id as string, label: `Só ${site.name}` })),
    { value: ALL_SITES, label: "Todos os locais deste cliente" },
  ];
  const ready =
    customer !== null &&
    sites !== undefined &&
    label.trim() !== "" &&
    (!mustChoose || siteId !== null);

  async function handleCreate() {
    if (!customer) return;
    setSaving(true);
    try {
      onCreated(
        await create({
          customerId: customer._id,
          siteId:
            siteId === null || siteId === ALL_SITES
              ? undefined
              : (siteId as Id<"maintenanceSites">),
          label,
          months,
        })
      );
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível criar o link"));
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Novo link</DialogTitle>
          <DialogDescription>
            Quem tiver o link vê a página e pode aprovar os orçamentos enviados. Crie um para cada
            pessoa: assim dá para desativar só o dela, por exemplo quando o síndico muda.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleCreate();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="link-customer">Cliente</Label>
            <CustomerPicker
              id="link-customer"
              value={customer}
              onChange={(next) => {
                setCustomer(next);
                setSiteId(null);
              }}
            />
          </div>
          {mustChoose ? (
            <div className="space-y-2">
              <Label htmlFor="link-site">O que o link mostra</Label>
              <Select value={siteId ?? ""} onValueChange={setSiteId}>
                <SelectTrigger id="link-site">
                  <SelectValue className="text-left" placeholder="Escolha o local" />
                </SelectTrigger>
                <SelectContent>
                  {siteItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Para um síndico, escolha só o prédio dele.
              </p>
            </div>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="link-label">Para quem</Label>
            <Input
              id="link-label"
              value={label}
              maxLength={80}
              placeholder="Ex.: Carlos, síndico"
              onChange={(event) => setLabel(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="link-months">Vale por</Label>
            <Select
              value={String(months)}
              onValueChange={(value) =>
                setMonths(TERMS.find((term) => String(term.value) === value)?.value ?? 12)
              }
            >
              <SelectTrigger id="link-months">
                <SelectValue className="text-left" />
              </SelectTrigger>
              <SelectContent>
                {TERMS.map((term) => (
                  <SelectItem key={term.value} value={String(term.value)}>
                    {term.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Voltar
            </Button>
            <Button type="submit" disabled={saving || !ready}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              Criar link
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
