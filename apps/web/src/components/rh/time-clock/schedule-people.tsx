import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { describeWorkSchedule, type WorkSchedule } from "@upcraft/ponto/pontoDay";
import { useMutation } from "convex/react";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Checkbox } from "@/components/ui/checkbox";
import { usePackedQuery } from "@/hooks/use-packed-query";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getErrorMessage } from "@/lib/errors";

/** O horário que vale para a pessoa hoje, em palavras. */
export function personScheduleLabel(person: {
  workScheduleName: string | null;
  legacySchedule: WorkSchedule | null;
}): string {
  if (person.workScheduleName) return person.workScheduleName;
  if (person.legacySchedule) return "Jornada própria antiga";
  return "Padrão da empresa";
}

/**
 * Aba Funcionários do editor: quem bate ponto e segue este horário. Marcar
 * põe a pessoa neste horário; desmarcar a devolve ao padrão da empresa. Vale
 * de hoje em diante.
 */
export function SchedulePeople({
  workScheduleId,
  scheduleName,
  active,
  canWrite,
}: {
  workScheduleId: string;
  scheduleName: string;
  active: boolean;
  canWrite: boolean;
}) {
  const people = usePackedQuery(api.timeClock.listClockPeople, {});
  const assign = useMutation(api.timeClockSchedules.assign);
  const [search, setSearch] = useState("");
  const [onlyHere, setOnlyHere] = useState(false);
  const [pending, setPending] = useState<Id<"users"> | null>(null);

  const clocking = useMemo(() => (people ?? []).filter((person) => person.clocksIn), [people]);
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return clocking.filter((person) => {
      if (onlyHere && person.workScheduleId !== workScheduleId) return false;
      if (!term) return true;
      return (
        person.name.toLowerCase().includes(term) ||
        (person.login ?? "").toLowerCase().includes(term)
      );
    });
  }, [clocking, search, onlyHere, workScheduleId]);
  const memberCount = clocking.filter((person) => person.workScheduleId === workScheduleId).length;

  async function toggle(userId: Id<"users">, name: string, member: boolean) {
    setPending(userId);
    try {
      await assign({ userId, workScheduleId: member ? workScheduleId : null });
      toast.success(member ? `${name} passa a seguir ${scheduleName}` : `${name} volta ao padrão da empresa`);
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao salvar"));
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Marque quem segue este horário. Quem não está em nenhum segue o padrão da empresa. A
        mudança vale de hoje em diante; os dias anteriores continuam lidos pelo horário da época.
        {!active ? " Horário inativo: ative-o para incluir pessoas." : ""}
      </p>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
          <Input
            className="pl-8"
            placeholder="Buscar nome ou login…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <Checkbox checked={onlyHere} onCheckedChange={(checked) => setOnlyHere(checked === true)} />
          Só quem segue este horário ({memberCount})
        </label>
      </div>
      {people === undefined ? (
        <p className="text-muted-foreground">Carregando...</p>
      ) : clocking.length === 0 ? (
        <p className="py-6 text-center text-muted-foreground">
          Ninguém bate ponto ainda. Libere a marcação em Configurações → Quem bate ponto.
        </p>
      ) : filtered.length === 0 ? (
        <p className="py-6 text-center text-muted-foreground">Ninguém corresponde ao filtro.</p>
      ) : (
        <div className="max-h-96 overflow-y-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12">Segue</TableHead>
                <TableHead>Pessoa</TableHead>
                <TableHead>Horário de hoje em diante</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((person) => {
                const member = person.workScheduleId === workScheduleId;
                return (
                  <TableRow key={person.userId}>
                    <TableCell>
                      <Checkbox
                        aria-label={`${person.name} segue ${scheduleName}`}
                        checked={member}
                        disabled={!canWrite || pending === person.userId || (!member && !active)}
                        onCheckedChange={(checked) =>
                          void toggle(person.userId, person.name, checked === true)
                        }
                      />
                    </TableCell>
                    <TableCell className="font-medium">
                      {person.name}
                      {person.login ? (
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          {person.login}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell
                      className={member ? undefined : "text-muted-foreground"}
                      title={person.legacySchedule ? describeWorkSchedule(person.legacySchedule) : undefined}
                    >
                      {personScheduleLabel(person)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
