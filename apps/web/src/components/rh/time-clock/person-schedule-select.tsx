import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import type { WorkSchedule } from "@rlpapp/shared/rh/pontoDay";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getErrorMessage } from "@/lib/errors";

import { personScheduleLabel } from "./schedule-people";

const DEFAULT_VALUE = "__default__";
const LEGACY_VALUE = "__legacy__";

/**
 * Horário de uma pessoa na lista de quem bate ponto (Configurações): troca
 * entre os horários ativos e o padrão da empresa, de hoje em diante.
 */
export function PersonScheduleSelect({
  person,
  canWrite,
}: {
  person: {
    userId: Id<"users">;
    name: string;
    workScheduleId: Id<"clockWorkSchedules"> | null;
    workScheduleName: string | null;
    legacySchedule: WorkSchedule | null;
  };
  canWrite: boolean;
}) {
  const view = useQuery(api.timeClockSchedules.list, canWrite ? {} : "skip");
  const assign = useMutation(api.timeClockSchedules.assign);
  const [saving, setSaving] = useState(false);

  if (!canWrite || !view) {
    return <span className="text-sm text-muted-foreground">{personScheduleLabel(person)}</span>;
  }
  const value = person.workScheduleId ?? (person.legacySchedule ? LEGACY_VALUE : DEFAULT_VALUE);
  const options = view.schedules.filter((row) => row.active || row._id === person.workScheduleId);

  async function change(next: string) {
    if (next === value || next === LEGACY_VALUE) return;
    setSaving(true);
    try {
      const workScheduleId = next === DEFAULT_VALUE ? null : (next as Id<"clockWorkSchedules">);
      await assign({ userId: person.userId, workScheduleId });
      toast.success(
        workScheduleId
          ? `${person.name}: ${options.find((row) => row._id === workScheduleId)?.name ?? "horário salvo"}`
          : `${person.name} segue o padrão da empresa`
      );
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao salvar"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Select value={value} disabled={saving} onValueChange={(next) => void change(next)}>
      <SelectTrigger aria-label={`Horário de ${person.name}`} className="h-8 w-56">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={DEFAULT_VALUE}>Padrão da empresa</SelectItem>
        {person.legacySchedule ? (
          <SelectItem value={LEGACY_VALUE} disabled>
            Jornada própria antiga
          </SelectItem>
        ) : null}
        {options.map((row) => (
          <SelectItem key={row._id} value={row._id}>
            {row.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
