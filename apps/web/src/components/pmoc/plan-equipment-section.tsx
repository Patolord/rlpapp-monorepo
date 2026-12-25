import { api } from "@rlpapp/backend/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Building2, Loader2, Pencil, Plus } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { PlanDetail } from "@/lib/engenharia/pmoc";
import { runWithToast } from "@/lib/errors";

type Equipment = PlanDetail["equipment"][number];
type InstalledEquipment = FunctionReturnType<
  typeof api.maintenancePlans.installedEquipment
>[number];

function EquipmentDialog({
  planId,
  equipment,
  onClose,
}: {
  planId: PlanDetail["_id"];
  equipment?: Equipment;
  onClose: () => void;
}) {
  const [tag, setTag] = useState(equipment?.tag ?? "");
  const [description, setDescription] = useState(equipment?.description ?? "");
  const [environment, setEnvironment] = useState(equipment?.environment ?? "");
  const [capacity, setCapacity] = useState(equipment?.capacity ?? "");
  const [active, setActive] = useState(equipment?.active ?? true);
  const [saving, setSaving] = useState(false);
  const save = useMutation(api.maintenancePlans.saveEquipmentItem);

  async function handleSave() {
    setSaving(true);
    const ok = await runWithToast(
      () =>
        save({
          planId,
          equipmentId: equipment?._id,
          tag,
          description,
          environment,
          capacity,
          active,
        }),
      "Equipamento salvo",
      "Não foi possível salvar o equipamento"
    );
    setSaving(false);
    if (ok) onClose();
  }

  const fields = [
    {
      id: "tag",
      label: "Identificação",
      hint: "Ex.: AC-01",
      value: tag,
      set: setTag,
      max: 40,
      required: true,
    },
    {
      id: "description",
      label: "Equipamento",
      hint: "Ex.: Split hi-wall LG",
      value: description,
      set: setDescription,
      max: 120,
      required: true,
    },
    {
      id: "environment",
      label: "Ambiente que atende",
      hint: "Ex.: Recepção",
      value: environment,
      set: setEnvironment,
      max: 80,
      required: false,
    },
    {
      id: "capacity",
      label: "Capacidade",
      hint: "Ex.: 24.000 BTU/h",
      value: capacity,
      set: setCapacity,
      max: 40,
      required: false,
    },
  ];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{equipment ? "Editar equipamento" : "Novo equipamento"}</DialogTitle>
          <DialogDescription>
            O técnico confere cada equipamento na visita do mês.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSave();
          }}
        >
          {fields.map((field) => (
            <div key={field.id} className="space-y-2">
              <Label htmlFor={`equipment-${field.id}`}>{field.label}</Label>
              <Input
                id={`equipment-${field.id}`}
                value={field.value}
                placeholder={field.hint}
                maxLength={field.max}
                required={field.required}
                onChange={(event) => field.set(event.target.value)}
              />
            </div>
          ))}
          {equipment ? (
            <Label htmlFor="equipment-active" className="flex items-center gap-2 font-normal">
              <Checkbox
                id="equipment-active"
                checked={active}
                onCheckedChange={(checked) => setActive(checked === true)}
              />
              Coberto pelo plano
            </Label>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Voltar
            </Button>
            <Button type="submit" disabled={saving || !tag.trim() || !description.trim()}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              Salvar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Escolhe, entre as máquinas que a obra instalou no local, as que o plano cobre. */
function InstalledEquipmentDialog({
  planId,
  installed,
  onClose,
}: {
  planId: PlanDetail["_id"];
  installed: InstalledEquipment[];
  onClose: () => void;
}) {
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const add = useMutation(api.maintenancePlans.addInstalledEquipment);
  const chosen = installed.flatMap(({ projectEquipmentId }) =>
    projectEquipmentId && !skipped.has(projectEquipmentId) ? [projectEquipmentId] : []
  );

  async function handleAdd() {
    setSaving(true);
    const ok = await runWithToast(
      () => add({ planId, projectEquipmentIds: chosen }),
      "Equipamentos no plano",
      "Não foi possível trazer os equipamentos"
    );
    setSaving(false);
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Trazer da obra</DialogTitle>
          <DialogDescription>
            As máquinas que a obra instalou neste local. Desmarque as que o plano não cobre. A
            identificação (AC-01, AC-02…) pode ser mudada depois.
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-80 divide-y overflow-y-auto rounded-md border bg-card">
          {installed.map((item) => {
            const id = item.projectEquipmentId;
            if (!id) return null;
            return (
              <li key={id}>
                <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted">
                  <Checkbox
                    checked={!skipped.has(id)}
                    onCheckedChange={(checked) =>
                      setSkipped((current) => {
                        const next = new Set(current);
                        if (checked === true) next.delete(id);
                        else next.add(id);
                        return next;
                      })
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{item.description}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[item.environment, item.capacity].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            Voltar
          </Button>
          <Button disabled={saving || chosen.length === 0} onClick={() => void handleAdd()}>
            {saving ? <Loader2 className="animate-spin" /> : null}
            {chosen.length === 1 ? "Trazer 1 equipamento" : `Trazer ${chosen.length} equipamentos`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PlanEquipmentSection({ plan, canWrite }: { plan: PlanDetail; canWrite: boolean }) {
  const [editing, setEditing] = useState<Equipment | "new" | null>(null);
  const [bringing, setBringing] = useState(false);
  const installed = useQuery(
    api.maintenancePlans.installedEquipment,
    canWrite ? { planId: plan._id } : "skip"
  );
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Equipamentos</h2>
        {canWrite ? (
          <div className="flex flex-wrap justify-end gap-2">
            {installed && installed.length > 0 ? (
              <Button size="sm" onClick={() => setBringing(true)}>
                <Building2 />
                Trazer {installed.length} da obra
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
              <Plus />
              Adicionar equipamento
            </Button>
          </div>
        ) : null}
      </div>
      {plan.equipment.length === 0 ? (
        <p className="rounded-xl border border-dashed bg-card px-4 py-6 text-center text-sm text-muted-foreground">
          Nenhum equipamento. Sem eles, o técnico não tem o que conferir na visita.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Identificação</TableHead>
                <TableHead>Equipamento</TableHead>
                <TableHead>Ambiente</TableHead>
                <TableHead>Capacidade</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {plan.equipment.map((equipment) => (
                <TableRow
                  key={equipment._id}
                  className={equipment.active ? undefined : "opacity-60"}
                >
                  <TableCell className="font-medium">
                    {equipment.tag}
                    {equipment.active ? null : (
                      <Badge variant="muted" className="ml-2">
                        Fora do plano
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>{equipment.description}</TableCell>
                  <TableCell>{equipment.environment ?? "–"}</TableCell>
                  <TableCell>{equipment.capacity ?? "–"}</TableCell>
                  <TableCell className="text-right">
                    {canWrite ? (
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Editar ${equipment.tag}`}
                        onClick={() => setEditing(equipment)}
                      >
                        <Pencil />
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {bringing && installed ? (
        <InstalledEquipmentDialog
          planId={plan._id}
          installed={installed}
          onClose={() => setBringing(false)}
        />
      ) : null}
      {editing ? (
        <EquipmentDialog
          planId={plan._id}
          equipment={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}
