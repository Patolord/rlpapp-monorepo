import { api } from "@rlpapp/backend/convex/_generated/api";
import { useMutation } from "convex/react";
import { Loader2, Pencil, Plus } from "lucide-react";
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

export function PlanEquipmentSection({ plan, canWrite }: { plan: PlanDetail; canWrite: boolean }) {
  const [editing, setEditing] = useState<Equipment | "new" | null>(null);
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Equipamentos</h2>
        {canWrite ? (
          <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
            <Plus />
            Adicionar equipamento
          </Button>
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
