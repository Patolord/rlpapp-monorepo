import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import {
  MANUAL_SERVICE_ORDER_TYPES,
  SERVICE_ORDER_TYPE_LABELS,
  type ServiceOrderType,
} from "@rlpapp/shared/manutencao/serviceOrders";
import { visitTitle } from "@rlpapp/shared/manutencao/sites";
import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { Loader2 } from "lucide-react";
import { useState } from "react";

import { SiteField, useSiteChoice } from "@/components/locais/site-field";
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
import { Textarea } from "@/components/ui/textarea";
import {
  fromDateTimeInput,
  toDateTimeInput,
  type ServiceOrderRow,
} from "@/lib/engenharia/service-orders";
import { runWithToast } from "@/lib/errors";

import { CustomerPicker, type PickedCustomer } from "./customer-picker";
import { TechnicianSelect } from "./technician-select";

const AUTO_FORM = "auto";

/** Próxima hora cheia: a sugestão de horário de uma OS nova. */
function nextHour(): number {
  const date = new Date();
  date.setHours(date.getHours() + 1, 0, 0, 0);
  return date.getTime();
}

/**
 * Abre uma OS ou, com `order`, altera a que ainda não começou. Monte com `key`
 * nova a cada abertura: os campos partem do que veio nas props.
 */
export function ServiceOrderFormDialog({
  order,
  initial,
  onCreate,
  onClose,
}: {
  order?: ServiceOrderRow;
  /** Campos já preenchidos de uma OS nova (ex.: vinda de um atendimento). */
  initial?: {
    type: ServiceOrderType;
    customer: PickedCustomer | null;
    siteId?: Id<"maintenanceSites">;
    description: string;
  };
  /** Quem abre a OS, no lugar de `serviceOrders.create`. */
  onCreate?: (fields: FunctionArgs<typeof api.serviceOrders.create>) => Promise<unknown>;
  onClose: () => void;
}) {
  const [type, setType] = useState<ServiceOrderType>(order?.type ?? initial?.type ?? "preventive");
  const [customer, setCustomer] = useState<PickedCustomer | null>(
    order?.customerId
      ? { _id: order.customerId, name: order.customerName }
      : (initial?.customer ?? null)
  );
  const place = useSiteChoice(customer, { saved: order, initialSiteId: initial?.siteId });
  const [technicianId, setTechnicianId] = useState<Id<"users"> | null>(order?.technicianId ?? null);
  const [when, setWhen] = useState(() => toDateTimeInput(order?.scheduledFor ?? nextHour()));
  const [formId, setFormId] = useState<string>(AUTO_FORM);
  const [description, setDescription] = useState(order?.description ?? initial?.description ?? "");
  const [saving, setSaving] = useState(false);

  const forms = useQuery(api.serviceOrderForms.list, order ? "skip" : {});
  const create = useMutation(api.serviceOrders.create);
  const update = useMutation(api.serviceOrders.updateScheduled);

  const scheduledFor = fromDateTimeInput(when);
  const ready = scheduledFor !== null && (order !== undefined || (customer !== null && place.settled));

  async function handleSave() {
    if (scheduledFor === null) return;
    const { siteId, address } = place;
    setSaving(true);
    const ok = await runWithToast(
      async () => {
        if (order) {
          await update({
            orderId: order._id,
            siteId,
            address,
            description,
            technicianId,
            scheduledFor,
          });
        } else if (customer) {
          await (onCreate ?? create)({
            type,
            customerId: customer._id,
            siteId,
            address,
            description,
            technicianId: technicianId ?? undefined,
            scheduledFor,
            formId: formId === AUTO_FORM ? undefined : (formId as Id<"serviceOrderForms">),
          });
        }
      },
      order ? "Ordem de serviço alterada" : "Ordem de serviço aberta",
      "Não foi possível salvar a ordem de serviço"
    );
    setSaving(false);
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{order ? "Alterar ordem de serviço" : "Nova ordem de serviço"}</DialogTitle>
          <DialogDescription>
            {order
              ? visitTitle(order)
              : "O técnico recebe um aviso no celular e a OS entra na agenda dele."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSave();
          }}
        >
          {order ? null : (
            <>
              <div className="space-y-2">
                <Label htmlFor="os-customer">Cliente</Label>
                <CustomerPicker
                  id="os-customer"
                  value={customer}
                  onChange={(next) => {
                    setCustomer(next);
                    place.typeAddress(null);
                  }}
                />
              </div>
              {customer ? <SiteField id="os-site" customer={customer} choice={place} /> : null}
              <div className="space-y-2">
                <Label htmlFor="os-type">Tipo</Label>
                <Select value={type} onValueChange={(value) => setType(value as ServiceOrderType)}>
                  <SelectTrigger id="os-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MANUAL_SERVICE_ORDER_TYPES.map((option) => (
                      <SelectItem key={option} value={option}>
                        {SERVICE_ORDER_TYPE_LABELS[option]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </>
          )}
          {order && customer && order.planId === null ? (
            <SiteField
              id="os-site"
              customer={customer}
              choice={place}
              emptyLabel="Sem local definido"
            />
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="os-when">Data e hora</Label>
              <Input
                id="os-when"
                type="datetime-local"
                value={when}
                onChange={(event) => setWhen(event.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="os-technician">Técnico</Label>
              <TechnicianSelect
                id="os-technician"
                value={technicianId}
                onChange={setTechnicianId}
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="os-address">Endereço</Label>
            <Input
              id="os-address"
              value={place.address}
              maxLength={200}
              onChange={(event) => place.typeAddress(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="os-description">O que precisa ser feito</Label>
            <Textarea
              id="os-description"
              value={description}
              maxLength={2000}
              rows={3}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          {!order && forms && forms.length > 0 ? (
            <div className="space-y-2">
              <Label htmlFor="os-form">Formulário</Label>
              <Select value={formId} onValueChange={setFormId}>
                <SelectTrigger id="os-form">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTO_FORM}>O padrão do tipo</SelectItem>
                  {forms.map((form) => (
                    <SelectItem key={form._id} value={form._id}>
                      {form.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Voltar
            </Button>
            <Button type="submit" disabled={saving || !ready}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              {order ? "Salvar" : "Abrir OS"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
