import { api } from "@rlpapp/backend/convex/_generated/api";
import { Link } from "@tanstack/react-router";
import { useConvex, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ArrowLeft, FileUp, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { chunkArray } from "@/lib/csv";
import {
  AUVO_FIELDS,
  countBy,
  formatSample,
  linkVisits,
  openAuvoFile,
  readVisits,
  suggestColumns,
  type AuvoField,
  type AuvoSheet,
  type ColumnMap,
  type Matches,
} from "@/lib/engenharia/auvo-import";
import { getErrorMessage } from "@/lib/errors";

import { Figure, Step, visitsLabel } from "./auvo-import-parts";
import { ReviewStep, type Review } from "./auvo-import-review";

/** Limites de `serviceOrderImport.run` e `serviceOrderImport.check`. */
const VISITS_PER_CALL = 50;
const TASKS_PER_CHECK = 1000;
const NAMES_PER_CHECK = 500;
const NO_COLUMN = "none";

type ImportResult = FunctionReturnType<typeof api.serviceOrderImport.run>;

const EMPTY_RESULT: ImportResult = {
  created: 0,
  updated: 0,
  withoutCustomer: 0,
  withoutSite: 0,
  pendingOpen: 0,
};

export function AuvoImportPage() {
  const convex = useConvex();
  const run = useMutation(api.serviceOrderImport.run);
  const [file, setFile] = useState<{ name: string; sheet: AuvoSheet } | null>(null);
  const [columns, setColumns] = useState<ColumnMap | null>(null);
  const [keepOtherColumns, setKeepOtherColumns] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [matches, setMatches] = useState<Matches>({ customers: new Map(), technicians: new Map() });
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const open = async (picked: File) => {
    try {
      const sheet = await openAuvoFile(picked);
      if (sheet.rows.length === 0) throw new Error("A primeira aba da planilha está vazia");
      setFile({ name: picked.name, sheet });
      setColumns(suggestColumns(sheet.headers));
      setReview(null);
      setResult(null);
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível ler a planilha"));
    }
  };

  const check = async () => {
    if (!file || !columns) return;
    setChecking(true);
    try {
      const reading = readVisits(file.sheet, columns, { now: Date.now(), keepOtherColumns });
      const customers = countBy(reading.visits, (visit) => visit.customerName);
      const technicians = countBy(
        reading.visits.filter((visit) => visit.technicianName),
        (visit) => visit.technicianName!
      );
      const found: Matches = { customers: new Map(), technicians: new Map() };
      let alreadyImported = 0;
      const ask = async (part: {
        taskIds?: string[];
        customerNames?: string[];
        technicianNames?: string[];
      }) => {
        const answer = await convex.query(api.serviceOrderImport.check, {
          taskIds: [],
          customerNames: [],
          technicianNames: [],
          ...part,
        });
        alreadyImported += answer.importedTaskIds.length;
        for (const { name, match } of answer.customers) if (match) found.customers.set(name, match);
        for (const { name, match } of answer.technicians) {
          if (match) found.technicians.set(name, match._id);
        }
      };
      for (const taskIds of chunkArray(reading.visits.map((visit) => visit.taskId), TASKS_PER_CHECK)) {
        await ask({ taskIds });
      }
      for (const customerNames of chunkArray(customers.map(([name]) => name), NAMES_PER_CHECK)) {
        await ask({ customerNames });
      }
      for (const technicianNames of chunkArray(technicians.map(([name]) => name), NAMES_PER_CHECK)) {
        await ask({ technicianNames });
      }
      setMatches(found);
      setReview({
        reading,
        alreadyImported,
        unknownCustomers: customers.filter(([name]) => !found.customers.has(name)),
        unknownTechnicians: technicians.filter(([name]) => !found.technicians.has(name)),
      });
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível conferir a planilha"));
    } finally {
      setChecking(false);
    }
  };

  const importAll = async () => {
    if (!review) return;
    const visits = linkVisits(review.reading.visits, matches);
    const total = { ...EMPTY_RESULT };
    setProgress(0);
    try {
      for (const batch of chunkArray(visits, VISITS_PER_CALL)) {
        const part = await run({ visits: batch });
        for (const key of Object.keys(total) as Array<keyof ImportResult>) total[key] += part[key];
        setProgress(total.created + total.updated);
      }
      setResult(total);
    } catch (error) {
      // O que já entrou fica: importar de novo atualiza em vez de duplicar.
      toast.error(getErrorMessage(error, "A importação parou no meio"), {
        description: `${total.created + total.updated} de ${visitsLabel(visits.length)} já entraram. Pode importar de novo: nada fica duplicado.`,
      });
    } finally {
      setProgress(null);
    }
  };

  const changeColumn = (key: AuvoField, index: number | null) => {
    setColumns((current) => current && { ...current, [key]: index });
    setReview(null);
  };

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/engenharia/ordens-servico"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          Ordens de serviço
        </Link>
        <h1 className="mt-2 text-2xl font-bold">Importar do Auvo</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Traz as visitas concluídas para o histórico de cada cliente. No Auvo, abra Relatórios,
          Tarefa, Download e escolha Excel. Importe os clientes antes, em Backoffice, Clientes, para
          as visitas já entrarem ligadas a eles.
        </p>
      </div>

      {result ? (
        <ResultPanel
          result={result}
          onAgain={() => {
            setFile(null);
            setColumns(null);
            setReview(null);
            setResult(null);
          }}
        />
      ) : (
        <>
          <FileStep
            file={file}
            disabled={checking || progress !== null}
            onPick={(picked) => void open(picked)}
          />
          {file && columns ? (
            <ColumnsStep
              sheet={file.sheet}
              columns={columns}
              keepOtherColumns={keepOtherColumns}
              checking={checking}
              disabled={checking || progress !== null}
              onColumn={changeColumn}
              onKeepOtherColumns={(keep) => {
                setKeepOtherColumns(keep);
                setReview(null);
              }}
              onCheck={() => void check()}
            />
          ) : null}
          {review ? (
            <ReviewStep
              review={review}
              matches={matches}
              progress={progress}
              onMatches={setMatches}
              onImport={() => void importAll()}
            />
          ) : null}
        </>
      )}
    </div>
  );
}

function FileStep({
  file,
  disabled,
  onPick,
}: {
  file: { name: string; sheet: AuvoSheet } | null;
  disabled: boolean;
  onPick: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <Step title="1. Planilha">
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={input}
          type="file"
          accept=".xlsx,.xls"
          aria-label="Planilha do Auvo"
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            const picked = event.target.files?.[0];
            // Limpa para poder escolher de novo o mesmo arquivo, corrigido.
            event.target.value = "";
            if (picked) onPick(picked);
          }}
        />
        <Button
          variant={file ? "outline" : "default"}
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          <FileUp />
          {file ? "Trocar planilha" : "Escolher planilha"}
        </Button>
        {file ? (
          <p className="min-w-0 text-sm">
            <span className="font-medium break-all">{file.name}</span>
            <span className="text-muted-foreground"> com {file.sheet.rows.length} linhas</span>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Excel (.xlsx ou .xls), uma tarefa por linha</p>
        )}
      </div>
    </Step>
  );
}

function ColumnsStep({
  sheet,
  columns,
  keepOtherColumns,
  checking,
  disabled,
  onColumn,
  onKeepOtherColumns,
  onCheck,
}: {
  sheet: AuvoSheet;
  columns: ColumnMap;
  keepOtherColumns: boolean;
  checking: boolean;
  disabled: boolean;
  onColumn: (key: AuvoField, index: number | null) => void;
  onKeepOtherColumns: (keep: boolean) => void;
  onCheck: () => void;
}) {
  const missing = AUVO_FIELDS.filter(({ key, required }) => required && columns[key] === null);
  return (
    <Step
      title="2. Colunas"
      hint="O app sugeriu a coluna de cada campo pelo nome. Confira pelo exemplo e troque o que estiver errado."
    >
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
        {AUVO_FIELDS.map(({ key, label, required }) => {
          const index = columns[key];
          const sample = index === null ? "" : formatSample(sheet, index, key);
          return (
            <div key={key} className="min-w-0 space-y-1">
              <Label htmlFor={`coluna-${key}`}>
                {label}
                {required ? <span className="text-muted-foreground"> (obrigatório)</span> : null}
              </Label>
              <Select
                value={index === null ? NO_COLUMN : String(index)}
                disabled={disabled}
                onValueChange={(next) => onColumn(key, next === NO_COLUMN ? null : Number(next))}
              >
                <SelectTrigger id={`coluna-${key}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_COLUMN}>Não tem na planilha</SelectItem>
                  {sheet.headers.map((header, at) =>
                    header ? (
                      <SelectItem key={at} value={String(at)}>
                        {header}
                      </SelectItem>
                    ) : null
                  )}
                </SelectContent>
              </Select>
              <p className="truncate text-xs text-muted-foreground">
                {index === null ? "Fica em branco" : sample ? `Ex.: ${sample}` : "Coluna vazia"}
              </p>
            </div>
          );
        })}
      </div>
      <Label className="flex items-start gap-2 font-normal">
        <Checkbox
          checked={keepOtherColumns}
          disabled={disabled}
          onCheckedChange={(checked) => onKeepOtherColumns(checked === true)}
        />
        <span>
          Juntar as outras colunas ao relato
          <span className="block text-xs text-muted-foreground">
            Útil quando a planilha traz as respostas dos questionários.
          </span>
        </span>
      </Label>
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={disabled || missing.length > 0} onClick={onCheck}>
          {checking ? <Loader2 className="animate-spin" /> : null}
          Conferir sem gravar
        </Button>
        {missing.length > 0 ? (
          <p className="text-sm text-muted-foreground">
            Escolha a coluna de: {missing.map(({ label }) => label).join(", ")}.
          </p>
        ) : null}
      </div>
    </Step>
  );
}

function ResultPanel({ result, onAgain }: { result: ImportResult; onAgain: () => void }) {
  return (
    <Step title="Histórico importado">
      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Figure label="Visitas criadas" value={result.created} />
        <Figure label="Visitas atualizadas" value={result.updated} />
        <Figure label="Pendências abertas" value={result.pendingOpen} />
        <Figure label="Sem cliente do cadastro" value={result.withoutCustomer} />
      </dl>
      {result.withoutSite > 0 ? (
        <p className="text-sm">
          {visitsLabel(result.withoutSite)} com cliente, mas sem local: o endereço da planilha não
          bate com nenhum local do cliente. Cadastre o local e importe a planilha de novo.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Link to="/engenharia/ordens-servico" className={buttonVariants()}>
          Ver ordens de serviço
        </Link>
        <Button variant="outline" onClick={onAgain}>
          Importar outra planilha
        </Button>
      </div>
    </Step>
  );
}
