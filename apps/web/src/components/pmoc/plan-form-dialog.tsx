import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import {
  addMonths,
  DEFAULT_PMOC_ACTIVITIES,
  PMOC_FREQUENCY_LABELS,
  type PmocActivity,
  type PmocFrequency,
} from "@rlpapp/shared/manutencao/pmoc";
import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { SiteField, useSiteChoice } from "@/components/locais/site-field";
import { CustomerPicker, type PickedCustomer } from "@/components/ordens-servico/customer-picker";
import { TechnicianSelect } from "@/components/ordens-servico/technician-select";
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
import { currentCompetence, type PlanDetail } from "@/lib/engenharia/pmoc";
import { runWithToast } from "@/lib/errors";

/** Cria um plano de PMOC ou, com `plan`, edita e renova o que existe. */
export function PlanFormDialog({ plan, onClose }: { plan?: PlanDetail; onClose: () => void }) {
  const [customer, setCustomer] = useState<PickedCustomer | null>(
    plan ? { _id: plan.customerId, name: plan.customerName } : null
  );
  const place = useSiteChoice(customer, { saved: plan });
  const [name, setName] = useState(plan?.name ?? "");
  const [start, setStart] = useState(() => plan?.startCompetence ?? currentCompetence());
  const [end, setEnd] = useState(() => plan?.endCompetence ?? addMonths(currentCompetence(), 11));
  const [visitDay, setVisitDay] = useState(String(plan?.visitDay ?? 10));
  const [technicianId, setTechnicianId] = useState<Id<"users"> | null>(plan?.technicianId ?? null);
  const [responsibleName, setResponsibleName] = useState(plan?.responsibleName ?? "");
  const [responsibleRegistry, setResponsibleRegistry] = useState(plan?.responsibleRegistry ?? "");
  const [responsibleArt, setResponsibleArt] = useState(plan?.responsibleArt ?? "");
  const [notes, setNotes] = useState(plan?.notes ?? "");
  const [activities, setActivities] = useState<PmocActivity[]>(
    plan?.activities ?? DEFAULT_PMOC_ACTIVITIES
  );
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();
  const create = useMutation(api.maintenancePlans.create);
  const update = useMutation(api.maintenancePlans.update);

  function changeActivity(index: number, patch: Partial<PmocActivity>) {
    setActivities((current) =>
      current.map((activity, position) =>
        position === index ? { ...activity, ...patch } : activity
      )
    );
  }

  async function handleSave() {
    const fields = {
      name,
      siteId: place.siteId,
      address: place.address,
      startCompetence: start,
      endCompetence: end,
      visitDay: Number(visitDay),
      technicianId: technicianId ?? undefined,
      responsibleName,
      responsibleRegistry,
      responsibleArt,
      activities,
      notes,
    };
    setSaving(true);
    let createdId: Id<"maintenancePlans"> | null = null;
    const ok = await runWithToast(
      async () => {
        if (plan) await update({ planId: plan._id, ...fields });
        else if (customer) createdId = await create({ customerId: customer._id, ...fields });
      },
      plan ? "Plano atualizado" : "Plano criado",
      "Não foi possível salvar o plano"
    );
    setSaving(false);
    if (!ok) return;
    onClose();
    if (createdId)
      await navigate({ to: "/engenharia/pmoc/$planId", params: { planId: createdId } });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{plan ? "Editar plano de PMOC" : "Novo plano de PMOC"}</DialogTitle>
          <DialogDescription>
            {plan
              ? "Para renovar, mude o fim da vigência. As visitas já agendadas acompanham a mudança."
              : "As visitas deste mês e do próximo são agendadas ao salvar; as demais, mês a mês."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSave();
          }}
        >
          {plan ? null : (
            <div className="space-y-2">
              <Label htmlFor="plan-customer">Cliente</Label>
              <CustomerPicker
                id="plan-customer"
                value={customer}
                onChange={(next) => {
                  setCustomer(next);
                  place.typeAddress(null);
                }}
              />
            </div>
          )}
          {customer ? (
            <SiteField
              id="plan-site"
              customer={customer}
              choice={place}
              emptyLabel={plan ? "Sem local definido" : undefined}
            />
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="plan-name">Unidade</Label>
              <Input
                id="plan-name"
                value={name}
                placeholder="Ex.: Prédio todo, 3º andar"
                maxLength={120}
                required
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="plan-address">Endereço</Label>
              <Input
                id="plan-address"
                value={place.address}
                maxLength={200}
                onChange={(event) => place.typeAddress(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="plan-start">Vigência: início</Label>
              <Input
                id="plan-start"
                type="month"
                value={start}
                required
                onChange={(event) => setStart(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="plan-end">Vigência: fim</Label>
              <Input
                id="plan-end"
                type="month"
                value={end}
                required
                onChange={(event) => setEnd(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="plan-day">Dia da visita no mês</Label>
              <Input
                id="plan-day"
                type="number"
                min={1}
                max={28}
                value={visitDay}
                required
                onChange={(event) => setVisitDay(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="plan-technician">Técnico</Label>
              <TechnicianSelect
                id="plan-technician"
                value={technicianId}
                onChange={setTechnicianId}
              />
            </div>
          </div>

          <fieldset className="space-y-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">Responsável técnico</legend>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="plan-responsible">Nome</Label>
                <Input
                  id="plan-responsible"
                  value={responsibleName}
                  maxLength={120}
                  required
                  onChange={(event) => setResponsibleName(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="plan-registry">Registro (CREA ou CFT)</Label>
                <Input
                  id="plan-registry"
                  value={responsibleRegistry}
                  maxLength={60}
                  required
                  onChange={(event) => setResponsibleRegistry(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="plan-art">ART ou TRT</Label>
                <Input
                  id="plan-art"
                  value={responsibleArt}
                  maxLength={60}
                  onChange={(event) => setResponsibleArt(event.target.value)}
                />
              </div>
            </div>
          </fieldset>

          <div className="space-y-2">
            <h3 className="text-sm font-medium">Atividades por equipamento</h3>
            <p className="text-xs text-muted-foreground">
              Já vêm as 20 do formulário atual, todas mensais. Na primeira visita o técnico confere
              todas; depois, cada uma volta no seu intervalo.
            </p>
            {activities.map((activity, index) => (
              <div key={activity.id} className="flex gap-2">
                <Input
                  aria-label={`Atividade ${index + 1}`}
                  value={activity.label}
                  maxLength={200}
                  onChange={(event) => changeActivity(index, { label: event.target.value })}
                />
                <Select
                  value={activity.frequency}
                  onValueChange={(value) =>
                    changeActivity(index, { frequency: value as PmocFrequency })
                  }
                >
                  <SelectTrigger aria-label="Periodicidade" className="w-36 shrink-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(PMOC_FREQUENCY_LABELS) as PmocFrequency[]).map((frequency) => (
                      <SelectItem key={frequency} value={frequency}>
                        {PMOC_FREQUENCY_LABELS[frequency]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label="Remover atividade"
                  onClick={() =>
                    setActivities((current) => current.filter((_, position) => position !== index))
                  }
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                setActivities((current) => [
                  ...current,
                  { id: crypto.randomUUID(), label: "", frequency: "monthly" },
                ])
              }
            >
              <Plus />
              Adicionar atividade
            </Button>
          </div>

          <div className="space-y-2">
            <Label htmlFor="plan-notes">Observações e recomendações</Label>
            <Textarea
              id="plan-notes"
              value={notes}
              rows={3}
              maxLength={2000}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Voltar
            </Button>
            <Button type="submit" disabled={saving || (!plan && (!customer || !place.settled))}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              {plan ? "Salvar" : "Criar plano"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
