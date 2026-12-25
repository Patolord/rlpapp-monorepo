import { formatCurrency } from "@rlpapp/shared/formatters";
import {
  itemTotalCents,
  REPAIR_ITEM_KIND_LABELS,
  type RepairItemKind,
} from "@rlpapp/shared/manutencao/repairQuotes";
import { Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { emptyItem, fromItemDraft, priceText, type ItemDraft } from "@/lib/engenharia/repair-quotes";

export type UsedItem = { description: string; unit: string; unitCents: number };

/** Itens do orçamento. Escolher um item já cobrado traz a unidade e o último preço. */
export function QuoteItemsEditor({
  items,
  usedItems,
  onChange,
}: {
  items: ItemDraft[];
  usedItems: UsedItem[];
  onChange: (items: ItemDraft[]) => void;
}) {
  const change = (key: string, patch: Partial<ItemDraft>) =>
    onChange(items.map((item) => (item.key === key ? { ...item, ...patch } : item)));

  function changeDescription(item: ItemDraft, description: string) {
    const used = usedItems.find((option) => option.description === description);
    change(item.key, {
      description,
      // Um preço já digitado vale mais que o de antes.
      ...(used && !item.price.trim()
        ? { unit: used.unit, price: priceText(used.unitCents) }
        : {}),
    });
  }

  return (
    <div className="space-y-3">
      <datalist id="repair-quote-items">
        {usedItems.map((item) => (
          <option key={item.description} value={item.description}>
            {formatCurrency(item.unitCents)} por {item.unit}
          </option>
        ))}
      </datalist>
      {items.map((item, index) => (
        <div
          key={item.key}
          className="grid grid-cols-[4.5rem_4rem_minmax(0,1fr)_2.25rem] items-center gap-2 rounded-lg border p-2 sm:grid-cols-[8.5rem_minmax(0,1fr)_4.5rem_4rem_8rem_7rem_2.25rem] sm:border-0 sm:p-0"
        >
          <Select
            value={item.kind ?? "other"}
            onValueChange={(kind) => change(item.key, { kind: kind as RepairItemKind })}
          >
            <SelectTrigger
              aria-label={`Tipo do item ${index + 1}`}
              className="col-span-4 w-full sm:col-span-1"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(REPAIR_ITEM_KIND_LABELS).map(([kind, label]) => (
                <SelectItem key={kind} value={kind}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            aria-label={`Item ${index + 1}`}
            placeholder="Peça ou serviço"
            list="repair-quote-items"
            value={item.description}
            maxLength={200}
            className="col-span-4 sm:col-span-1"
            onChange={(event) => changeDescription(item, event.target.value)}
          />
          <Input
            aria-label={`Quantidade do item ${index + 1}`}
            inputMode="decimal"
            value={item.quantity}
            className="text-right tabular-nums"
            onChange={(event) => change(item.key, { quantity: event.target.value })}
          />
          <Input
            aria-label={`Unidade do item ${index + 1}`}
            value={item.unit}
            maxLength={12}
            onChange={(event) => change(item.key, { unit: event.target.value })}
          />
          <Input
            aria-label={`Preço unitário do item ${index + 1}`}
            inputMode="decimal"
            placeholder="Preço (R$)"
            value={item.price}
            className="text-right tabular-nums"
            onChange={(event) => change(item.key, { price: event.target.value })}
          />
          <span className="order-last col-span-4 text-right text-sm font-medium tabular-nums sm:order-none sm:col-span-1">
            {formatCurrency(itemTotalCents(fromItemDraft(item)))}
          </span>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Tirar o item ${index + 1}`}
            onClick={() => onChange(items.filter((other) => other.key !== item.key))}
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button variant="outline" size="sm" onClick={() => onChange([...items, emptyItem()])}>
        <Plus />
        Adicionar item
      </Button>
    </div>
  );
}
