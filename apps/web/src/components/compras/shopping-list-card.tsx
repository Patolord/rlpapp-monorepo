import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatCurrency, formatNumber } from "@rlpapp/shared";
import { useQuery } from "convex/react";
import { ReceiptText } from "lucide-react";
import { Fragment, useState } from "react";
import { toast } from "sonner";

import { PurchaseOrderFormDialog } from "@/components/compras/purchase-order-form-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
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
import {
  draftOrder,
  estimatedCents,
  groupShoppingItems,
  parseQuantity,
  quantityInput,
  remainingQuantity,
  type OrderDraft,
  type ShoppingItem,
} from "@/lib/compras/shopping-list";

/**
 * Lista de compras da obra: o que os orçamentos aprovados pedem menos o que já
 * está em OC. Marque os itens de um fornecedor e gere a OC preenchida. Não
 * aparece na obra sem orçamento.
 */
export function ShoppingListCard({ projectId }: { projectId: Id<"projects"> }) {
  const list = useQuery(api.purchaseOrders.shoppingList, { projectId });
  const canOrder = useCan("compras.write");
  const [showDone, setShowDone] = useState(false);
  /** Quantidade a comprar dos itens marcados, como digitada. */
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<OrderDraft | null>(null);

  if (!list || list.items.length === 0) return null;
  const pending = list.items.filter((item) => remainingQuantity(item) > 0);
  const doneCount = list.items.length - pending.length;
  const shown = showDone ? list.items : pending;
  // Um item que outra pessoa comprou nesse meio-tempo sai da escolha.
  const selected = pending.filter((item) => item.key in chosen);

  function toggle(items: readonly ShoppingItem[], checked: boolean) {
    setChosen((current) => {
      const next = { ...current };
      for (const item of items) {
        if (checked) next[item.key] ??= quantityInput(remainingQuantity(item));
        else delete next[item.key];
      }
      return next;
    });
  }

  function createOrder() {
    const lines = selected.map((item) => ({ item, quantity: parseQuantity(chosen[item.key]!) }));
    const invalid = lines.find((line) => line.quantity === null);
    if (invalid) {
      toast.error(`Quantidade inválida em "${invalid.item.description}"`);
      return;
    }
    setDraft(draftOrder(lines as { item: ShoppingItem; quantity: number }[]));
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Lista de compras</CardTitle>
        <p className="text-sm text-muted-foreground">
          {pending.length === 0
            ? "Tudo o que os orçamentos aprovados pedem já está em ordem de compra."
            : `Falta comprar ${pending.length === 1 ? "1 item" : `${pending.length} itens`} dos orçamentos aprovados.`}
        </p>
        {canOrder && pending.length > 0 ? (
          <CardAction>
            <Button size="sm" disabled={selected.length === 0} onClick={createOrder}>
              <ReceiptText />
              Gerar OC{selected.length > 0 ? ` (${selected.length})` : ""}
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="p-0">
        {shown.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                {canOrder ? <TableHead className="w-10" /> : null}
                <TableHead>Item</TableHead>
                <TableHead className="text-right">Orçado</TableHead>
                <TableHead className="text-right">Em OC</TableHead>
                <TableHead className="text-right">{canOrder ? "Comprar" : "Falta"}</TableHead>
                <TableHead className="text-right">Custo orçado do que falta</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {groupShoppingItems(shown).map((group) => {
                const open = group.items.filter((item) => remainingQuantity(item) > 0);
                return (
                  <Fragment key={group.label}>
                    <TableRow className="bg-muted/50 hover:bg-muted/50">
                      {canOrder ? (
                        <TableCell>
                          {open.length > 0 ? (
                            <Checkbox
                              aria-label={`Marcar tudo de ${group.label}`}
                              checked={open.every((item) => item.key in chosen)}
                              onCheckedChange={(checked) => toggle(open, checked)}
                            />
                          ) : null}
                        </TableCell>
                      ) : null}
                      <TableCell colSpan={5} className="font-semibold">
                        {group.label}
                      </TableCell>
                    </TableRow>
                    {group.items.map((item) => (
                      <ItemRow
                        key={item.key}
                        item={item}
                        groupLabel={group.label}
                        canOrder={canOrder}
                        quantity={chosen[item.key]}
                        onToggle={(checked) => toggle([item], checked)}
                        onQuantity={(value) =>
                          setChosen((current) => ({ ...current, [item.key]: value }))
                        }
                      />
                    ))}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-6 py-3 text-xs text-muted-foreground">
          {doneCount > 0 ? (
            <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setShowDone(!showDone)}>
              {showDone ? "Esconder os já comprados" : `Mostrar os já comprados (${doneCount})`}
            </Button>
          ) : null}
          {list.unapprovedSheets.length > 0 ? (
            <span>Fora da lista, sem aprovação do cliente: {list.unapprovedSheets.join(", ")}.</span>
          ) : null}
          {list.truncated ? <span>A obra é grande demais: a lista pode estar incompleta.</span> : null}
        </div>
      </CardContent>
      <PurchaseOrderFormDialog
        open={draft !== null}
        onOpenChange={(open) => !open && setDraft(null)}
        projectId={projectId}
        draft={draft ?? undefined}
        onCreated={() => setChosen({})}
      />
    </Card>
  );
}

function ItemRow({
  item,
  groupLabel,
  canOrder,
  quantity,
  onToggle,
  onQuantity,
}: {
  item: ShoppingItem;
  groupLabel: string;
  canOrder: boolean;
  /** Indefinida quando o item não está marcado. */
  quantity: string | undefined;
  onToggle: (checked: boolean) => void;
  onQuantity: (value: string) => void;
}) {
  const remaining = remainingQuantity(item);
  const cents = estimatedCents(item, remaining);
  const amount = (value: number) => `${formatNumber(value)}${item.unit ? ` ${item.unit}` : ""}`;
  return (
    <TableRow>
      {canOrder ? (
        <TableCell>
          {remaining > 0 ? (
            <Checkbox
              aria-label={`Comprar ${item.description}`}
              checked={quantity !== undefined}
              onCheckedChange={onToggle}
            />
          ) : null}
        </TableCell>
      ) : null}
      <TableCell>
        <div className="font-medium">{item.description}</div>
        <div className="text-xs text-muted-foreground tabular-nums">
          {[
            item.sheet === groupLabel ? null : item.sheet,
            item.orders.length > 0 ? `OC ${item.orders.map((order) => order.number).join(", ")}` : null,
            item.plannedQuantity === 0 ? "não está mais no orçamento" : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
      </TableCell>
      <TableCell className="text-right whitespace-nowrap tabular-nums">{amount(item.plannedQuantity)}</TableCell>
      <TableCell className="text-right whitespace-nowrap tabular-nums">
        {item.orderedQuantity > 0 ? amount(item.orderedQuantity) : "—"}
      </TableCell>
      <TableCell className="text-right whitespace-nowrap tabular-nums">
        {quantity === undefined ? (
          amount(remaining)
        ) : (
          <Input
            aria-label={`Quantidade de ${item.description}`}
            inputMode="decimal"
            className="ml-auto h-8 w-24 text-right"
            value={quantity}
            onChange={(event) => onQuantity(event.target.value)}
          />
        )}
      </TableCell>
      <TableCell className="text-right whitespace-nowrap tabular-nums">
        {remaining === 0 ? "—" : cents === null ? "Sem preço" : formatCurrency(cents)}
      </TableCell>
    </TableRow>
  );
}
