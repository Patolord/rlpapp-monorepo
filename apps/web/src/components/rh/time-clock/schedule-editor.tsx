import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import {
  sameWeekSchedule,
  WORK_SCHEDULE_KIND_LABEL,
  workScheduleNameError,
  type WeekSchedule,
} from "@rlpapp/shared/rh/workSchedules";
import { useMutation, useQuery } from "convex/react";
import { Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import {
  emptyWeekDraft,
  parseWeekDraft,
  toWeekDraft,
  type WeekDraft,
} from "@/lib/work-schedule-draft";

import { SchedulePeople } from "./schedule-people";
import { ScheduleWeekTable } from "./schedule-week-table";

/** O que o editor abre: um horário existente, ou um novo (vazio ou cópia). */
export type ScheduleEditorTarget =
  | { mode: "edit"; workScheduleId: Id<"clockWorkSchedules"> }
  | { mode: "new"; copy?: { name: string; days: WeekSchedule } };

type Draft = { name: string; active: boolean; makeDefault: boolean; week: WeekDraft };
type Tab = "horario" | "funcionarios";

/**
 * "Editar horário": nome, tipo, status e a semana (aba Horário) e quem segue o
 * horário (aba Funcionários). "Copiar horário" abre um novo com a mesma semana.
 */
export function ScheduleEditorDialog({
  target,
  canWrite,
  onTargetChange,
}: {
  target: ScheduleEditorTarget | null;
  canWrite: boolean;
  onTargetChange: (target: ScheduleEditorTarget | null) => void;
}) {
  const view = useQuery(api.timeClockSchedules.list, target ? {} : "skip");
  const create = useMutation(api.timeClockSchedules.create);
  const update = useMutation(api.timeClockSchedules.update);
  const setDefault = useMutation(api.timeClockSchedules.setDefault);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tab, setTab] = useState<Tab>("horario");
  const [saving, setSaving] = useState(false);

  const row =
    target?.mode === "edit"
      ? (view?.schedules.find((item) => item._id === target.workScheduleId) ?? null)
      : null;
  const targetKey = !target
    ? null
    : target.mode === "edit"
      ? target.workScheduleId
      : `new:${target.copy?.name ?? ""}`;

  // Recarrega o rascunho ao abrir outro horário (não a cada atualização da lista).
  const loadedKey = useRef<string | null>(null);
  useEffect(() => {
    if (!target) {
      setDraft(null);
      loadedKey.current = null;
      return;
    }
    if (loadedKey.current === targetKey) return;
    if (target.mode === "new") {
      setDraft({
        name: target.copy ? `Cópia de ${target.copy.name}` : "",
        active: true,
        makeDefault: false,
        week: target.copy ? toWeekDraft(target.copy.days) : emptyWeekDraft(),
      });
    } else if (row) {
      setDraft({ name: row.name, active: row.active, makeDefault: row.isDefault, week: toWeekDraft(row.days) });
    } else {
      return;
    }
    setTab("horario");
    loadedKey.current = targetKey;
  }, [target, targetKey, row]);

  const parsed = draft ? parseWeekDraft(draft.week) : null;
  const nameError = draft ? workScheduleNameError(draft.name) : null;
  const firstDefault = view?.defaultScheduleId === null;
  const dirty =
    draft !== null &&
    (row === null ||
      draft.name.trim() !== row.name ||
      draft.active !== row.active ||
      (draft.makeDefault && !row.isDefault) ||
      (parsed?.days ? !sameWeekSchedule(parsed.days, row.days) : true));
  const canSave = canWrite && !saving && dirty && !nameError && Boolean(parsed?.days);

  async function save() {
    if (!draft || !parsed?.days || !target) return;
    setSaving(true);
    try {
      const fields = { name: draft.name, active: draft.active, days: parsed.days };
      let id: Id<"clockWorkSchedules">;
      if (target.mode === "edit") {
        id = target.workScheduleId;
        await update({ workScheduleId: id, ...fields });
      } else {
        id = await create(fields);
      }
      if (draft.makeDefault && !row?.isDefault) await setDefault({ workScheduleId: id });
      toast.success(target.mode === "edit" ? "Horário salvo" : "Horário criado");
      if (target.mode === "new") {
        onTargetChange({ mode: "edit", workScheduleId: id });
      }
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao salvar"));
    } finally {
      setSaving(false);
    }
  }

  const title = target?.mode === "edit" ? "Editar horário" : "Novo horário";
  const loading = target?.mode === "edit" && (view === undefined || draft === null);
  const missing = target?.mode === "edit" && view !== undefined && row === null;

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => (!open && !saving ? onTargetChange(null) : undefined)}
    >
      <DialogContent className="sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {title}
            {row?.isDefault ? <Badge variant="info">Padrão da empresa</Badge> : null}
          </DialogTitle>
          <DialogDescription>
            Um ou dois períodos por dia; dia sem horário é folga. A leitura das marcações usa o
            horário do dia da semana, e uma mudança vale de hoje em diante (os dias anteriores
            continuam lidos pelo horário da época). Nenhuma marcação é bloqueada por estar fora do
            horário.
          </DialogDescription>
        </DialogHeader>

        {missing ? (
          <p className="text-muted-foreground">Este horário foi apagado.</p>
        ) : loading || !draft ? (
          <p className="text-muted-foreground">Carregando...</p>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-[1fr_10rem_10rem]">
              <div className="space-y-1.5">
                <Label htmlFor="work-schedule-name">Nome</Label>
                <Input
                  id="work-schedule-name"
                  disabled={!canWrite || saving}
                  value={draft.name}
                  placeholder="Horário Comercial Obra"
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="work-schedule-kind">Tipo</Label>
                <Select value="weekly" disabled>
                  <SelectTrigger id="work-schedule-kind">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="weekly">{WORK_SCHEDULE_KIND_LABEL.weekly}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="work-schedule-status">Status</Label>
                <Select
                  value={draft.active ? "active" : "inactive"}
                  disabled={!canWrite || saving}
                  onValueChange={(value) => setDraft({ ...draft, active: value === "active" })}
                >
                  <SelectTrigger id="work-schedule-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Ativo</SelectItem>
                    <SelectItem value="inactive">Inativo</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div role="tablist" aria-label="Seções do horário" className="flex gap-1 border-b border-border">
              {(
                [
                  ["horario", "Horário"],
                  ["funcionarios", "Funcionários"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className={cn(
                    "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    tab === key
                      ? "border-primary text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  )}
                >
                  {label}
                  {key === "funcionarios" && row ? ` (${row.peopleCount})` : ""}
                </button>
              ))}
            </div>

            {tab === "horario" ? (
              <div className="space-y-3">
                <ScheduleWeekTable
                  week={draft.week}
                  errors={parsed?.errors ?? []}
                  disabled={!canWrite || saving}
                  onChange={(week) => setDraft({ ...draft, week })}
                />
                <p className="text-xs text-muted-foreground">
                  Almoço livre: o horário do almoço pode variar até 1 h antes ou depois do previsto;
                  só a duração conta. Sem ele, o almoço é no horário da tabela.
                </p>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={draft.makeDefault}
                    disabled={!canWrite || saving || Boolean(row?.isDefault) || !draft.active}
                    onCheckedChange={(checked) => setDraft({ ...draft, makeDefault: checked === true })}
                  />
                  Padrão da empresa: vale para quem bate ponto e não está em nenhum horário
                  {row?.isDefault ? " (para trocar, marque outro horário como padrão)" : ""}
                  {firstDefault && !row?.isDefault ? " (hoje vale a jornada antiga)" : ""}
                </label>
                {nameError && draft.name !== "" ? (
                  <p className="text-xs text-destructive">{nameError}</p>
                ) : null}
                {parsed?.error ? <p className="text-xs text-destructive">{parsed.error}</p> : null}
              </div>
            ) : row ? (
              <SchedulePeople
                workScheduleId={row._id}
                scheduleName={row.name}
                active={row.active}
                canWrite={canWrite}
              />
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Salve o horário para escolher quem segue ele.
              </p>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <div>
            {row && canWrite && parsed?.days ? (
              <Button
                variant="outline"
                disabled={saving}
                onClick={() => onTargetChange({ mode: "new", copy: { name: row.name, days: parsed.days! } })}
              >
                <Copy className="size-4" />
                Copiar horário
              </Button>
            ) : null}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" disabled={saving} onClick={() => onTargetChange(null)}>
              Cancelar
            </Button>
            <Button disabled={!canSave} onClick={() => void save()}>
              Salvar
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

