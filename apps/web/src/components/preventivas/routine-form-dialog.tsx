import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import {
  addMonths,
  PMOC_FREQUENCY_LABELS,
  type PmocFrequency,
} from "@rlpapp/shared/manutencao/pmoc";
import { LAST_VISIT_DAY } from "@rlpapp/shared/manutencao/routines";
import { useMutation } from "convex/react";
import { Loader2 } from "lucide-react";
import { useState } from "react";

import { SiteField, useSiteChoice } from "@/components/locais/site-field";
import type { PickedCustomer } from "@/components/ordens-servico/customer-picker";
import { TechnicianSelect } from "@/components/ordens-servico/technician-select";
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
import { usePackedQuery } from "@/hooks/use-packed-query";
import { currentCompetence } from "@/lib/engenharia/pmoc";
import type { RoutineRow } from "@/lib/engenharia/routines";
import { runWithToast } from "@/lib/errors";

import { CustomersPicker, type PickableCustomer } from "./customers-picker";

/** O cliente da rotina, quando ela é de um só. */
function singleCustomer(
  routine: RoutineRow | undefined,
  customers: PickableCustomer[] | undefined,
  chosen: ReadonlySet<Id<"customers">>
): PickedCustomer | null {
  if (routine) return { _id: routine.customerId, name: routine.customerName };
  const found = chosen.size === 1 ? customers?.find((item) => chosen.has(item._id)) : undefined;
  return found
    ? { _id: found._id, name: found.name, address: found.address ?? undefined }
    : null;
}

/** Cria rotinas para um ou vários clientes ou, com `routine`, edita a que existe. */
export function RoutineFormDialog({
  routine,
  withRoutine,
  onClose,
}: {
  routine?: RoutineRow;
  withRoutine: ReadonlySet<string>;
  onClose: () => void;
}) {
  const customers = usePackedQuery(api.customers.list, routine ? "skip" : { activeOnly: true });
  const [customerIds, setCustomerIds] = useState<Set<Id<"customers">>>(new Set());
  const [frequency, setFrequency] = useState<PmocFrequency>(routine?.frequency ?? "monthly");
  const [technicianId, setTechnicianId] = useState(routine?.technicianId ?? null);
  const [start, setStart] = useState(
    () => routine?.startCompetence ?? addMonths(currentCompetence(), 1)
  );
  const [end, setEnd] = useState(routine?.endCompetence ?? "");
  const [spread, setSpread] = useState(!routine);
  const [visitDay, setVisitDay] = useState(String(routine?.visitDay ?? 10));
  const [name, setName] = useState(routine?.name ?? "");
  const [notes, setNotes] = useState(routine?.notes ?? "");
  const [saving, setSaving] = useState(false);
  const create = useMutation(api.maintenanceRoutines.create);
  const update = useMutation(api.maintenanceRoutines.update);

  // Local, serviço e endereço são de um cliente só; em lote, cada local ganha a
  // rotina dele, com o endereço do cadastro.
  const single = routine !== undefined || customerIds.size === 1;
  const customer = singleCustomer(routine, customers, customerIds);
  const place = useSiteChoice(customer, { saved: routine });
  const allSites = !routine && place.site === null ? (place.sites?.length ?? 0) : 0;

  async function handleSave() {
    const fields = {
      frequency,
      technicianId: technicianId ?? undefined,
      startCompetence: start,
      endCompetence: end || undefined,
      notes,
      ...(single
        ? { name, siteId: place.siteId, address: allSites > 1 ? undefined : place.address }
        : {}),
    };
    setSaving(true);
    const ok = await runWithToast(
      async () => {
        if (routine) {
          await update({ routineId: routine._id, visitDay: Number(visitDay), ...fields });
        } else {
          await create({
            customerIds: [...customerIds],
            visitDay: spread ? undefined : Number(visitDay),
            ...fields,
          });
        }
      },
      routine
        ? "Rotina atualizada"
        : single && allSites <= 1
          ? "Rotina criada"
          : "Rotinas criadas",
      "Não foi possível salvar a rotina"
    );
    setSaving(false);
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{routine ? routine.customerName : "Nova rotina de preventiva"}</DialogTitle>
          <DialogDescription>
            {routine
              ? "As visitas já agendadas acompanham a mudança, menos as que foram remarcadas à mão."
              : "Escolha um ou vários clientes. As visitas entram sozinhas na agenda, sempre em dia útil."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSave();
          }}
        >
          {routine ? null : (
            <CustomersPicker
              customers={customers}
              withRoutine={withRoutine}
              value={customerIds}
              onChange={setCustomerIds}
            />
          )}
          {customer ? (
            <SiteField
              id="routine-site"
              customer={customer}
              choice={place}
              emptyLabel={
                routine ? "Sem local definido" : "Todos os locais sem rotina"
              }
              emptyIsValid={!routine && (place.sites?.length ?? 0) > 1}
            />
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="routine-frequency">De quanto em quanto tempo</Label>
              <Select
                value={frequency}
                onValueChange={(value) => setFrequency(value as PmocFrequency)}
              >
                <SelectTrigger id="routine-frequency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(PMOC_FREQUENCY_LABELS) as PmocFrequency[]).map((option) => (
                    <SelectItem key={option} value={option}>
                      {PMOC_FREQUENCY_LABELS[option]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="routine-technician">Técnico</Label>
              <TechnicianSelect
                id="routine-technician"
                value={technicianId}
                onChange={setTechnicianId}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="routine-start">Primeiro mês</Label>
              <Input
                id="routine-start"
                type="month"
                value={start}
                required
                onChange={(event) => setStart(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="routine-end">Fim do contrato (opcional)</Label>
              <Input
                id="routine-end"
                type="month"
                value={end}
                min={start}
                onChange={(event) => setEnd(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            {routine ? null : (
              <Label htmlFor="routine-spread" className="flex items-start gap-2 font-normal">
                <Checkbox
                  id="routine-spread"
                  checked={spread}
                  onCheckedChange={(checked) => setSpread(checked === true)}
                />
                <span>
                  Escolher os dias por mim
                  <span className="block text-xs text-muted-foreground">
                    Divide as visitas pelos dias úteis do mês e deixa os endereços próximos em dias
                    seguidos, contando o que o técnico já tem.
                  </span>
                </span>
              </Label>
            )}
            {spread ? null : (
              <div className="space-y-2">
                <Label htmlFor="routine-day">Dia da visita no mês</Label>
                <Input
                  id="routine-day"
                  type="number"
                  min={1}
                  max={LAST_VISIT_DAY}
                  value={visitDay}
                  required
                  className="sm:w-40"
                  onChange={(event) => setVisitDay(event.target.value)}
                />
              </div>
            )}
          </div>

          {single ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="routine-name">Serviço (opcional)</Label>
                <Input
                  id="routine-name"
                  value={name}
                  placeholder="Ex.: Limpeza dos dutos"
                  maxLength={120}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="routine-address">Endereço</Label>
                {allSites > 1 ? (
                  <p id="routine-address" className="py-2 text-sm text-muted-foreground">
                    O de cada local
                  </p>
                ) : (
                  <Input
                    id="routine-address"
                    value={place.address}
                    maxLength={200}
                    onChange={(event) => place.typeAddress(event.target.value)}
                  />
                )}
              </div>
            </div>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="routine-notes">Orientações para o técnico (opcional)</Label>
            <Textarea
              id="routine-notes"
              value={notes}
              rows={2}
              maxLength={1000}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Voltar
            </Button>
            <Button type="submit" disabled={saving || (!routine && customerIds.size === 0) || (single && !place.sites)}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              {routine
                ? "Salvar"
                : customerIds.size > 1 || allSites > 1
                  ? "Criar rotinas"
                  : "Criar rotina"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
