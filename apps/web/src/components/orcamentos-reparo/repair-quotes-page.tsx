import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatCurrency } from "@rlpapp/shared/formatters";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { HandCoins, Plus } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";
import { usePackedQuery } from "@/hooks/use-packed-query";
import {
  approvedSince,
  repairQueues,
  totalOf,
  type RepairQueue,
} from "@/lib/engenharia/repair-quotes";
import { monthOf, monthRange } from "@/lib/engenharia/service-orders";
import { cn } from "@/lib/utils";

import { NewQuoteDialog } from "./new-quote-dialog";
import { RepairQuotesTable } from "./repair-quotes-table";
import { UnquotedTable } from "./unquoted-table";

const EMPTY: Record<RepairQueue, { title: string; description: string }> = {
  "a-preparar": {
    title: "Nenhum orçamento a preparar",
    description: "Quando o técnico relata um problema na visita, o rascunho aparece aqui.",
  },
  "sem-orcamento": {
    title: "Toda pendência já tem orçamento",
    description: "Aparecem aqui as visitas com pendência aberta que ninguém orçou.",
  },
  "para-aprovar": {
    title: "Nada esperando aprovação",
    description: "Todo orçamento passa pela diretoria ou pela engenharia antes de ir ao cliente.",
  },
  "para-enviar": {
    title: "Nenhum orçamento liberado para enviar",
    description: "Aparecem aqui os aprovados por dentro que ainda não foram ao cliente.",
  },
  aguardando: {
    title: "Nenhum orçamento esperando resposta",
    description: "Aparecem aqui os que foram enviados, do que espera há mais tempo ao mais novo.",
  },
  aprovados: {
    title: "Nenhum orçamento aprovado ainda",
    description: "Quando o cliente aprova, a OS do reparo se abre sozinha.",
  },
  perdidos: {
    title: "Nenhum orçamento recusado ou descartado",
    description: "Ficam aqui com o motivo que o cliente deu.",
  },
};

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-2xl font-bold tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}

const count = (n: number) => `${n} ${n === 1 ? "orçamento" : "orçamentos"}`;

export function RepairQuotesPage({
  queue,
  onQueueChange,
}: {
  queue: RepairQueue;
  onQueueChange: (queue: RepairQueue) => void;
}) {
  const data = usePackedQuery(api.repairQuotes.list, {});
  const canWrite = useCan("ordens.write");
  const [now] = useState(() => Date.now());
  const [creating, setCreating] = useState(false);
  if (data === undefined) return <LoadingState />;

  const queues = repairQueues(data.quotes, now);
  const approvedThisMonth = approvedSince(data.quotes, monthRange(monthOf(now)).from);
  const tabs: Array<{ value: RepairQueue; label: string; count: number }> = [
    { value: "a-preparar", label: "A preparar", count: queues["a-preparar"].length },
    { value: "sem-orcamento", label: "Pendências sem orçamento", count: data.unquoted.length },
    { value: "para-aprovar", label: "Para aprovar", count: queues["para-aprovar"].length },
    { value: "para-enviar", label: "Para enviar", count: queues["para-enviar"].length },
    { value: "aguardando", label: "Aguardando o cliente", count: queues.aguardando.length },
    { value: "aprovados", label: "Aprovados pelo cliente", count: queues.aprovados.length },
    { value: "perdidos", label: "Recusados", count: queues.perdidos.length },
  ];
  const quotes = queue === "sem-orcamento" ? [] : queues[queue];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Orçamentos de reparo</h1>
          <p className="text-sm text-muted-foreground">
            O que os técnicos acharam ou o cliente pediu, com preço, até a aprovação abrir a OS.
          </p>
        </div>
        {canWrite ? (
          <Button onClick={() => setCreating(true)}>
            <Plus />
            Novo orçamento
          </Button>
        ) : null}
      </div>
      {creating ? <NewQuoteDialog onClose={() => setCreating(false)} /> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="A preparar"
          value={String(queues["a-preparar"].length + data.unquoted.length)}
          detail="Rascunhos e pendências sem orçamento"
        />
        <Stat
          label="Para aprovar"
          value={String(queues["para-aprovar"].length)}
          detail="Esperam a diretoria ou a engenharia"
        />
        <Stat
          label="Aguardando o cliente"
          value={formatCurrency(totalOf(queues.aguardando))}
          detail={count(queues.aguardando.length)}
        />
        <Stat
          label="Aprovado neste mês"
          value={formatCurrency(totalOf(approvedThisMonth))}
          detail={count(approvedThisMonth.length)}
        />
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Ver">
        {tabs.map((tab) => (
          <button
            key={tab.value}
            type="button"
            aria-pressed={queue === tab.value}
            onClick={() => onQueueChange(tab.value)}
            className={cn(
              "inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
              queue === tab.value
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-card hover:bg-muted"
            )}
          >
            {tab.label}
            <span
              className={cn(
                "rounded-full px-1.5 text-xs tabular-nums",
                queue === tab.value ? "bg-primary-foreground/20" : "bg-muted"
              )}
            >
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {queue === "sem-orcamento" && data.unquoted.length > 0 ? (
        <UnquotedTable orders={data.unquoted} canWrite={canWrite} />
      ) : quotes.length > 0 ? (
        <RepairQuotesTable quotes={quotes} queue={queue} now={now} />
      ) : (
        <div className="rounded-xl border bg-card">
          <EmptyState icon={<HandCoins />} {...EMPTY[queue]} />
        </div>
      )}
    </div>
  );
}
