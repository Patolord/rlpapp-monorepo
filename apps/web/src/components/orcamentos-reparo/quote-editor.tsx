import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatCurrency } from "@rlpapp/shared/formatters";
import {
  repairQuotePriceCents,
  type RepairQuotePricing,
} from "@rlpapp/shared/manutencao/repairQuotes";
import { useMutation, useQuery } from "convex/react";
import { ClipboardCheck, Save, Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  emptyItem,
  filledItems,
  isUnreadablePrice,
  parsePrice,
  priceText,
  toItemDraft,
  type RepairQuoteDetail,
} from "@/lib/engenharia/repair-quotes";
import { getErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

import { QuoteItemsEditor } from "./quote-items-editor";
import { QuoteMargin } from "./quote-margin";
import { QuotePhotosField } from "./quote-photos-field";

const PRICING_LABELS: Record<RepairQuotePricing, string> = {
  closed: "Preço fechado",
  items: "Preço por item",
};

const TERM_FIELDS = [
  { key: "payment", label: "Pagamento" },
  { key: "warranty", label: "Garantia" },
  { key: "clientProvides", label: "Por conta do cliente" },
  { key: "terms", label: "Outras condições (opcional)" },
] as const;

const COST_FIELDS = [
  { key: "materialCents", label: "Material" },
  { key: "laborCents", label: "Mão de obra" },
  { key: "otherCents", label: "Outros" },
] as const;

/** Os campos de texto, como estão digitados. */
function textsOf(quote: RepairQuoteDetail) {
  return {
    reference: quote.reference ?? "",
    equipment: quote.equipment ?? "",
    problem: quote.problem,
    service: quote.service ?? "",
    leadTime: quote.leadTime ?? "",
    payment: quote.payment ?? "",
    warranty: quote.warranty ?? "",
    clientProvides: quote.clientProvides ?? "",
    terms: quote.terms ?? "",
  };
}

/**
 * Preparo do orçamento: o texto que o cliente lê, o preço, as condições e o
 * custo previsto. Quem não aprova pede a aprovação; quem aprova já envia.
 */
export function QuoteEditor({
  quote,
  canClear,
  onSubmitted,
  onCleared,
}: {
  quote: RepairQuoteDetail;
  canClear: boolean;
  onSubmitted: () => void;
  onCleared: () => void;
}) {
  const save = useMutation(api.repairQuotes.save);
  const submit = useMutation(api.repairQuotes.submit);
  const clear = useMutation(api.repairQuotes.clear);
  const usedItems = useQuery(api.repairQuotes.items, {});
  const [texts, setTexts] = useState(() => textsOf(quote));
  const [pricing, setPricing] = useState<RepairQuotePricing>(quote.pricing);
  const [closedPrice, setClosedPrice] = useState(priceText(quote.closedCents));
  const [items, setItems] = useState(() => quote.items.map(toItemDraft));
  const [photoIds, setPhotoIds] = useState(quote.photoIds);
  const [validDays, setValidDays] = useState(String(quote.validDays));
  const [costs, setCosts] = useState(() => ({
    materialCents: priceText(quote.costs?.materialCents ?? null),
    laborCents: priceText(quote.costs?.laborCents ?? null),
    otherCents: priceText(quote.costs?.otherCents ?? null),
  }));
  const [saving, setSaving] = useState(false);

  const setText = (key: keyof typeof texts, value: string) =>
    setTexts((current) => ({ ...current, [key]: value }));

  const filled = filledItems(items, pricing);
  const unpriced = filled.filter((item) => item.unitCents === null).length;
  const closedCents = parsePrice(closedPrice);
  const total = repairQuotePriceCents({ pricing, closedCents, items: filled });
  const typedCosts = Object.values(costs).some((cost) => cost.trim() !== "")
    ? {
        materialCents: parsePrice(costs.materialCents) ?? 0,
        laborCents: parsePrice(costs.laborCents) ?? 0,
        otherCents: parsePrice(costs.otherCents) ?? 0,
      }
    : undefined;
  const missing = missingText();

  /** O que ainda falta para o orçamento poder sair. */
  function missingText(): string | null {
    if (!quote.hasCustomer) return "Falta vincular o cliente ao cadastro";
    if (pricing === "closed") {
      if (!texts.service.trim()) return "Falta escrever o que vamos fazer";
      return total > 0 ? null : "Falta o preço";
    }
    if (unpriced > 0) {
      return `${unpriced} ${unpriced === 1 ? "item sem preço" : "itens sem preço"}`;
    }
    if (!texts.problem.trim() && !texts.service.trim()) return "Falta escrever o serviço";
    return total > 0 ? null : "Falta o preço";
  }

  /** Salva e, se pedido, segue com o que foi salvo. */
  async function run(next?: (revision: number) => Promise<unknown>): Promise<boolean> {
    const prices = pricing === "closed" ? [closedPrice] : items.map((item) => item.price);
    if ([...prices, ...Object.values(costs)].some(isUnreadablePrice)) {
      toast.error("Um dos valores não foi entendido. Escreva só o número, como 350,00.");
      return false;
    }
    setSaving(true);
    try {
      const revision = await save({
        quoteId: quote._id,
        ...texts,
        pricing,
        closedCents: closedCents ?? undefined,
        items: filled,
        photoIds,
        validDays: Number(validDays),
        costs: typedCosts,
      });
      await next?.(revision);
      return true;
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível salvar o orçamento"));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function handleSave() {
    if (await run()) toast.success("Orçamento salvo");
  }

  async function handleSubmit() {
    if (!(await run(() => submit({ quoteId: quote._id })))) return;
    toast.success("Aprovação pedida à diretoria e à engenharia");
    onSubmitted();
  }

  async function handleClear() {
    if (await run((revision) => clear({ quoteId: quote._id, revision }))) onCleared();
  }

  function choosePricing(next: RepairQuotePricing) {
    setPricing(next);
    if (next === "items" && items.length === 0) setItems([emptyItem()]);
  }

  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-xl border bg-card p-4">
        <div className="grid gap-4 sm:grid-cols-[14rem_minmax(0,1fr)]">
          <div className="space-y-2">
            <Label htmlFor="quote-reference">Número da proposta (opcional)</Label>
            <Input
              id="quote-reference"
              placeholder="27.00000PRC"
              maxLength={40}
              value={texts.reference}
              onChange={(event) => setText("reference", event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="quote-equipment">Equipamento</Label>
            <Input
              id="quote-equipment"
              maxLength={200}
              value={texts.equipment}
              onChange={(event) => setText("equipment", event.target.value)}
            />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="quote-problem">
            {quote.visit ? "O que encontramos" : "O que foi pedido"} (o cliente lê)
          </Label>
          <Textarea
            id="quote-problem"
            rows={3}
            value={texts.problem}
            onChange={(event) => setText("problem", event.target.value)}
          />
        </div>
        <QuotePhotosField photos={quote.photos} selectedIds={photoIds} onChange={setPhotoIds} />
        <div className="space-y-2">
          <Label htmlFor="quote-service">O que vamos fazer (o cliente lê)</Label>
          <Textarea
            id="quote-service"
            rows={5}
            value={texts.service}
            onChange={(event) => setText("service", event.target.value)}
          />
        </div>
      </section>

      <section className="space-y-4 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">Preço</h2>
          <div className="flex gap-2" role="group" aria-label="Como mostrar o preço">
            {(Object.keys(PRICING_LABELS) as RepairQuotePricing[]).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={pricing === option}
                onClick={() => choosePricing(option)}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  pricing === option
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-card hover:bg-muted"
                )}
              >
                {PRICING_LABELS[option]}
              </button>
            ))}
          </div>
        </div>
        {pricing === "closed" ? (
          <div className="max-w-60 space-y-2">
            <Label htmlFor="quote-closed-price">Preço total (R$)</Label>
            <Input
              id="quote-closed-price"
              inputMode="decimal"
              className="text-right text-lg font-semibold tabular-nums"
              value={closedPrice}
              onChange={(event) => setClosedPrice(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Com materiais, mão de obra e impostos. O cliente vê só o total.
            </p>
          </div>
        ) : (
          <>
            <QuoteItemsEditor items={items} usedItems={usedItems ?? []} onChange={setItems} />
            <p className="flex items-baseline justify-between gap-4 border-t pt-3">
              <span className="text-sm text-muted-foreground">Total para o cliente</span>
              <span className="text-xl font-bold tabular-nums">{formatCurrency(total)}</span>
            </p>
          </>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-dashed bg-muted/40 p-4">
        <h2 className="text-base font-semibold">Custo previsto (só o escritório vê)</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {COST_FIELDS.map(({ key, label }) => (
            <div key={key} className="space-y-2">
              <Label htmlFor={`quote-cost-${key}`}>{label} (R$)</Label>
              <Input
                id={`quote-cost-${key}`}
                inputMode="decimal"
                className="bg-card text-right tabular-nums"
                value={costs[key]}
                onChange={(event) =>
                  setCosts((current) => ({ ...current, [key]: event.target.value }))
                }
              />
            </div>
          ))}
        </div>
        {typedCosts ? <QuoteMargin priceCents={total} costs={typedCosts} /> : null}
      </section>

      <section className="space-y-4 rounded-xl border bg-card p-4">
        <h2 className="text-base font-semibold">Condições</h2>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
          <div className="space-y-2">
            <Label htmlFor="quote-lead-time">Prazo do serviço</Label>
            <Input
              id="quote-lead-time"
              placeholder="7 dias após a aprovação"
              maxLength={200}
              value={texts.leadTime}
              onChange={(event) => setText("leadTime", event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="quote-valid-days">Validade em dias</Label>
            <Input
              id="quote-valid-days"
              type="number"
              min={1}
              max={180}
              value={validDays}
              onChange={(event) => setValidDays(event.target.value)}
            />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {TERM_FIELDS.map(({ key, label }) => (
            <div key={key} className="space-y-2">
              <Label htmlFor={`quote-${key}`}>{label}</Label>
              <Textarea
                id={`quote-${key}`}
                rows={3}
                value={texts[key]}
                onChange={(event) => setText(key, event.target.value)}
              />
            </div>
          ))}
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {missing ? <p className="mr-2 text-sm text-muted-foreground">{missing}</p> : null}
        <Button variant="outline" disabled={saving} onClick={() => void handleSave()}>
          <Save />
          Salvar
        </Button>
        {canClear ? (
          <Button disabled={saving || missing !== null} onClick={() => void handleClear()}>
            <Send />
            Aprovar e enviar
          </Button>
        ) : (
          <Button disabled={saving || missing !== null} onClick={() => void handleSubmit()}>
            <ClipboardCheck />
            Pedir aprovação
          </Button>
        )}
      </div>
    </div>
  );
}
