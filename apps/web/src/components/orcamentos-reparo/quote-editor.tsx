import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatCurrency } from "@rlpapp/shared/formatters";
import { quoteTotalCents } from "@rlpapp/shared/manutencao/repairQuotes";
import { useMutation, useQuery } from "convex/react";
import { Check, Save, Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  fromItemDraft,
  isBlankItem,
  toItemDraft,
  type RepairQuoteDetail,
} from "@/lib/engenharia/repair-quotes";
import { getErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

import { QuoteItemsEditor } from "./quote-items-editor";

/** Preparo do orçamento: o texto que o cliente lê, as fotos, os itens com preço e as condições. */
export function QuoteEditor({
  quote,
  onSend,
}: {
  quote: RepairQuoteDetail;
  /** Chamado com tudo salvo. */
  onSend: () => void;
}) {
  const save = useMutation(api.repairQuotes.save);
  const usedItems = useQuery(api.repairQuotes.items, {});
  const [problem, setProblem] = useState(quote.problem);
  const [items, setItems] = useState(() => quote.items.map(toItemDraft));
  const [photoIds, setPhotoIds] = useState(quote.photoIds);
  const [terms, setTerms] = useState(quote.terms ?? "");
  const [validDays, setValidDays] = useState(String(quote.validDays));
  const [saving, setSaving] = useState(false);

  const filled = items.filter((item) => !isBlankItem(item)).map(fromItemDraft);
  const unpriced = filled.filter((item) => item.unitCents === null).length;
  const total = quoteTotalCents(filled);

  async function saveAll(): Promise<boolean> {
    setSaving(true);
    try {
      await save({
        quoteId: quote._id,
        problem,
        items: filled,
        photoIds,
        terms,
        validDays: Number(validDays),
      });
      return true;
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível salvar o orçamento"));
      return false;
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <section className="space-y-2 rounded-xl border bg-card p-4">
        <Label htmlFor="quote-problem">O que encontramos (o cliente lê)</Label>
        <Textarea
          id="quote-problem"
          rows={5}
          value={problem}
          onChange={(event) => setProblem(event.target.value)}
        />
        {quote.photos.length > 0 ? (
          <fieldset className="space-y-2 pt-2">
            <legend className="text-sm font-medium">Fotos que o cliente vê</legend>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {quote.photos.map((photo, index) => {
                const selected = photoIds.includes(photo._id);
                return (
                  <button
                    key={photo._id}
                    type="button"
                    aria-pressed={selected}
                    aria-label={`Foto ${index + 1}`}
                    onClick={() =>
                      setPhotoIds((current) =>
                        selected
                          ? current.filter((id) => id !== photo._id)
                          : [...current, photo._id]
                      )
                    }
                    className={cn(
                      "relative overflow-hidden rounded-md border-2 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected ? "border-primary" : "border-transparent opacity-50"
                    )}
                  >
                    <img src={photo.url} alt="" className="aspect-square w-full object-cover" />
                    {selected ? (
                      <Check className="absolute top-1 right-1 size-5 rounded-full bg-primary p-0.5 text-primary-foreground" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ) : null}
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h2 className="text-base font-semibold">Itens e preços</h2>
        <QuoteItemsEditor items={items} usedItems={usedItems ?? []} onChange={setItems} />
        <p className="flex items-baseline justify-between gap-4 border-t pt-3">
          <span className="text-sm text-muted-foreground">
            {unpriced > 0
              ? `${unpriced} ${unpriced === 1 ? "item sem preço" : "itens sem preço"}`
              : "Total para o cliente"}
          </span>
          <span className="text-xl font-bold tabular-nums">{formatCurrency(total)}</span>
        </p>
      </section>

      <section className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
        <div className="space-y-2">
          <Label htmlFor="quote-terms">Condições (opcional)</Label>
          <Textarea
            id="quote-terms"
            rows={3}
            placeholder="Pagamento, prazo para fazer o reparo e garantia"
            value={terms}
            onChange={(event) => setTerms(event.target.value)}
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
      </section>

      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          disabled={saving}
          onClick={() => void saveAll().then((ok) => ok && toast.success("Orçamento salvo"))}
        >
          <Save />
          Salvar
        </Button>
        <Button
          disabled={saving || unpriced > 0 || total <= 0 || !quote.hasCustomer}
          onClick={() => void saveAll().then((ok) => ok && onSend())}
        >
          <Send />
          Enviar ao cliente
        </Button>
      </div>
    </div>
  );
}
