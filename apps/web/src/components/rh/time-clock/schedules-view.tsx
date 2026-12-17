import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { describeWorkSchedule } from "@rlpapp/shared/rh/pontoDay";
import {
  describeWeekSchedule,
  WORK_SCHEDULE_KIND_LABEL,
} from "@rlpapp/shared/rh/workSchedules";
import { useMutation, useQuery } from "convex/react";
import { Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useCan } from "@/hooks/use-can";
import { getErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

import { ScheduleEditorDialog, type ScheduleEditorTarget } from "./schedule-editor";

type StatusFilter = "active" | "inactive" | "all";

const STATUS_FILTERS: Array<[StatusFilter, string]> = [
  ["active", "Ativos"],
  ["inactive", "Inativos"],
  ["all", "Todos"],
];

/** RH > Ponto > Horários: a lista de horários com filtro, busca e o editor. */
export function TimeClockSchedulesView() {
  const canWrite = useCan("rh.ponto.write");
  const view = useQuery(api.timeClockSchedules.list, {});
  const remove = useMutation(api.timeClockSchedules.remove);
  const [status, setStatus] = useState<StatusFilter>("active");
  const [search, setSearch] = useState("");
  const [target, setTarget] = useState<ScheduleEditorTarget | null>(null);
  const [removing, setRemoving] = useState<Id<"clockWorkSchedules"> | null>(null);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (view?.schedules ?? []).filter((row) => {
      if (status === "active" && !row.active) return false;
      if (status === "inactive" && row.active) return false;
      return !term || row.name.toLowerCase().includes(term);
    });
  }, [view, status, search]);

  async function removeSchedule(id: Id<"clockWorkSchedules">, name: string) {
    if (!window.confirm(`Apagar o horário "${name}"? Não dá para desfazer.`)) return;
    setRemoving(id);
    try {
      await remove({ workScheduleId: id });
      toast.success(`Horário "${name}" apagado`);
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao apagar"));
    } finally {
      setRemoving(null);
    }
  }

  return (
    <Card>
      <CardHeader className="gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Horários</CardTitle>
          {canWrite ? (
            <Button size="sm" onClick={() => setTarget({ mode: "new" })}>
              <Plus className="size-4" />
              Novo horário
            </Button>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">
          Cada pessoa que bate ponto segue um horário, ou o padrão da empresa. O app e o painel
          leem as marcações pelo horário do dia da semana (o que é entrada, almoço e saída, e os
          horários sugeridos quando alguém esquece uma marcação), e os lembretes de entrada não
          saem na folga.
        </p>
        {view && view.defaultScheduleId === null ? (
          <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
            Nenhum horário é o padrão da empresa ainda: quem não está em um horário segue a jornada
            antiga
            {view.legacyCompanySchedule ? ` (${describeWorkSchedule(view.legacyCompanySchedule)}, todos os dias)` : ""}
            . Abra um horário e marque &quot;Padrão da empresa&quot;.
          </p>
        ) : null}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div
            role="group"
            aria-label="Status dos horários"
            className="flex w-fit gap-1 rounded-md border border-border bg-card p-1"
          >
            {STATUS_FILTERS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={status === key}
                onClick={() => setStatus(key)}
                className={cn(
                  "rounded-sm px-3 py-1 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  status === key
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="relative max-w-sm flex-1">
            <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
            <Input
              className="pl-8"
              placeholder="Buscar horário…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {view === undefined ? (
          <p className="text-muted-foreground">Carregando...</p>
        ) : view.schedules.length === 0 ? (
          <p className="py-8 text-center text-muted-foreground">
            Nenhum horário cadastrado.{canWrite ? " Crie o primeiro em Novo horário." : ""}
          </p>
        ) : filtered.length === 0 ? (
          <p className="py-8 text-center text-muted-foreground">Nenhum horário corresponde ao filtro.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Horário</TableHead>
                <TableHead className="text-right">Pessoas</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-24">
                  <span className="sr-only">Ações</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((row) => (
                <TableRow key={row._id}>
                  <TableCell className="font-medium">
                    <span className="flex flex-wrap items-center gap-2">
                      {row.name}
                      {row.isDefault ? <Badge variant="info">Padrão</Badge> : null}
                    </span>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {WORK_SCHEDULE_KIND_LABEL[row.kind]}
                  </TableCell>
                  <TableCell className="max-w-md text-sm tabular-nums">
                    {describeWeekSchedule(row.days)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{row.peopleCount}</TableCell>
                  <TableCell>
                    <Badge variant={row.active ? "success" : "muted"}>
                      {row.active ? "Ativo" : "Inativo"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`${canWrite ? "Editar" : "Ver"} ${row.name}`}
                        onClick={() => setTarget({ mode: "edit", workScheduleId: row._id })}
                      >
                        <Pencil className="size-4" />
                      </Button>
                      {canWrite ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Apagar ${row.name}`}
                          disabled={removing === row._id}
                          onClick={() => void removeSchedule(row._id, row.name)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <ScheduleEditorDialog target={target} canWrite={canWrite} onTargetChange={setTarget} />
      </CardContent>
    </Card>
  );
}
