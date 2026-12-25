import { SERVICE_ORDER_TYPE_LABELS } from "@rlpapp/shared/manutencao/serviceOrders";
import { Loader2 } from "lucide-react";
import { useMemo, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { countBy, type AuvoReading, type Matches } from "@/lib/engenharia/auvo-import";

import { Figure, Step, visitsLabel } from "./auvo-import-parts";
import { CustomerPicker } from "./customer-picker";
import { TechnicianSelect } from "./technician-select";

const SAMPLE_VISITS = 6;

export type Review = {
  reading: AuvoReading;
  alreadyImported: number;
  /** Nomes que o app não achou sozinho, do mais frequente ao menos. */
  unknownCustomers: Array<[string, number]>;
  unknownTechnicians: Array<[string, number]>;
};

const formatDay = (at: number) =>
  new Date(at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

export function ReviewStep({
  review,
  matches,
  progress,
  onMatches,
  onImport,
}: {
  review: Review;
  matches: Matches;
  progress: number | null;
  onMatches: (matches: Matches) => void;
  onImport: () => void;
}) {
  const { visits, skipped, unknownTypes } = review.reading;
  const period = useMemo(() => {
    const dates = visits.map((visit) => visit.date).sort((a, b) => a - b);
    return dates.length ? `${formatDay(dates[0])} a ${formatDay(dates.at(-1)!)}` : null;
  }, [visits]);
  const skippedReasons = countBy(skipped, (row) => row.reason);
  const withoutCustomer = visits.filter((visit) => !matches.customers.has(visit.customerName)).length;
  const importing = progress !== null;

  if (visits.length === 0) {
    return (
      <Step title="3. Conferência" hint="Nenhuma linha pode ser importada. Confira as colunas.">
        <SkippedList reasons={skippedReasons} />
      </Step>
    );
  }
  return (
    <Step title="3. Conferência" hint="Nada foi gravado ainda.">
      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Figure label="Visitas novas" value={visits.length - review.alreadyImported} />
        <Figure label="Já importadas, serão atualizadas" value={review.alreadyImported} />
        <Figure label="Linhas que ficam de fora" value={skipped.length} />
        <Figure label="Visitas sem cliente do cadastro" value={withoutCustomer} />
      </dl>
      <p className="text-sm text-muted-foreground">
        Período: {period}. Pendências dos últimos 90 dias entram na aba Pendências; as mais antigas
        ficam só no histórico.
      </p>
      <SkippedList reasons={skippedReasons} />
      {unknownTypes.length > 0 ? (
        <p className="text-sm">
          Entram como visita técnica, por não terem um tipo igual no app:{" "}
          {unknownTypes.map(({ name, count }) => `${name} (${count})`).join(", ")}.
        </p>
      ) : null}

      <NameMatches
        title="Clientes que o app não achou"
        hint={
          review.alreadyImported > 0
            ? "Escolha o cliente do cadastro. As visitas que já foram ligadas a um cliente continuam com ele."
            : "Escolha o cliente do cadastro. Sem escolha, a visita entra só com o nome da planilha."
        }
        names={review.unknownCustomers}
      >
        {(name, id) => (
          <CustomerPicker
            id={id}
            value={matches.customers.get(name) ?? null}
            onChange={(customer) => {
              const customers = new Map(matches.customers);
              if (customer) customers.set(name, customer);
              else customers.delete(name);
              onMatches({ ...matches, customers });
            }}
          />
        )}
      </NameMatches>
      <NameMatches
        title="Técnicos que o app não achou"
        hint="Quem já saiu da empresa pode ficar só com o nome."
        names={review.unknownTechnicians}
      >
        {(name, id) => (
          <TechnicianSelect
            id={id}
            value={matches.technicians.get(name) ?? null}
            emptyLabel="Manter só o nome"
            onChange={(technicianId) => {
              const technicians = new Map(matches.technicians);
              if (technicianId) technicians.set(name, technicianId);
              else technicians.delete(name);
              onMatches({ ...matches, technicians });
            }}
          />
        )}
      </NameMatches>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Como vão ficar</h3>
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tarefa</TableHead>
                <TableHead>Data</TableHead>
                <TableHead>Cliente</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Técnico</TableHead>
                <TableHead>Pendência</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visits.slice(0, SAMPLE_VISITS).map((visit) => (
                <TableRow key={visit.taskId}>
                  <TableCell className="tabular-nums">{visit.taskId}</TableCell>
                  <TableCell className="tabular-nums">{formatDay(visit.date)}</TableCell>
                  <TableCell>
                    {matches.customers.get(visit.customerName)?.name ?? visit.customerName}
                  </TableCell>
                  <TableCell>{SERVICE_ORDER_TYPE_LABELS[visit.type]}</TableCell>
                  <TableCell>{visit.technicianName ?? "Não informado"}</TableCell>
                  <TableCell className="max-w-64 truncate">{visit.pendingNote ?? "Não"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={importing} onClick={onImport}>
          {importing ? <Loader2 className="animate-spin" /> : null}
          {importing
            ? `Importando ${progress} de ${visits.length}`
            : `Importar ${visitsLabel(visits.length)}`}
        </Button>
        <p className="text-sm text-muted-foreground" role="status">
          {importing
            ? "Não feche esta página."
            : "Ninguém recebe aviso, e importar de novo não duplica."}
        </p>
      </div>
    </Step>
  );
}

function SkippedList({ reasons }: { reasons: Array<[string, number]> }) {
  if (reasons.length === 0) return null;
  return (
    <p className="text-sm">
      Ficam de fora: {reasons.map(([reason, count]) => `${reason[0].toLowerCase()}${reason.slice(1)} (${count})`).join(", ")}.
    </p>
  );
}

function NameMatches({
  title,
  hint,
  names,
  children,
}: {
  title: string;
  hint: string;
  names: Array<[string, number]>;
  children: (name: string, id: string) => ReactNode;
}) {
  if (names.length === 0) return null;
  return (
    <div className="space-y-2">
      <div>
        <h3 className="text-sm font-semibold">
          {title} ({names.length})
        </h3>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      <ul className="max-h-96 divide-y overflow-y-auto rounded-md border">
        {names.map(([name, count], index) => {
          const id = `${title}-${index}`;
          return (
            <li key={name} className="grid items-center gap-2 p-3 sm:grid-cols-2">
              <Label htmlFor={id} className="block min-w-0">
                <span className="block break-words">{name}</span>
                <span className="block text-xs font-normal text-muted-foreground">
                  {visitsLabel(count)}
                </span>
              </Label>
              {children(name, id)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
