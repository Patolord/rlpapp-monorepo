import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatCurrency } from "@rlpapp/shared";
import { useMutation } from "convex/react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { runWithToast } from "@/lib/errors";

import { paymentSourceOf, type CashReviewItem, type PaymentSource } from "./cash";
import { CashItemLine } from "./cash-item-line";

const SHOWN = 5;

/** Devido, mas fora da conta até alguém conferir: cada grupo com o que resolve. */
export function CashReview({
  items,
  count,
  canWrite,
  hasBalance,
  onPlan,
  onEntry,
}: {
  items: CashReviewItem[];
  count: number;
  canWrite: boolean;
  hasBalance: boolean;
  onPlan: (source: PaymentSource) => void;
  onEntry: (entryId: string) => void;
}) {
  const markPaid = useMutation(api.cashflow.markOrdersPaid);
  const [saving, setSaving] = useState(false);
  const late = items.filter((item) => item.direction === "in");
  const unconfirmed = items.filter(
    (item) => item.kind === "purchase_order" && item.dueOn !== null
  );
  const undated = items.filter((item) => item.direction === "out" && item.dueOn === null);

  async function handleMarkPaid(orders: CashReviewItem[]) {
    if (
      orders.length > 1 &&
      !window.confirm(
        `Marcar ${orders.length} ordens de compra como pagas antes do último saldo informado?`
      )
    ) {
      return;
    }
    setSaving(true);
    await runWithToast(
      () =>
        markPaid({
          purchaseOrderIds: orders.map((order) => order.sourceId as Id<"purchaseOrders">),
        }),
      orders.length > 1 ? "Ordens marcadas como pagas" : "Ordem marcada como paga",
      "Não foi possível marcar como paga"
    );
    setSaving(false);
  }

  const planButton = (item: CashReviewItem) => {
    const source = paymentSourceOf(item);
    if (!canWrite || !source) return null;
    return (
      <Button size="sm" variant="outline" onClick={() => onPlan(source)}>
        Definir datas
      </Button>
    );
  };

  return (
    <div className="space-y-6">
      <ReviewGroup
        title="Recebimentos atrasados"
        hint="Cobre o cliente. Só voltam para a conta com um vencimento novo ou o recebimento."
        items={late}
        action={(item) =>
          canWrite && item.kind === "entry" && item.sourceId ? (
            <Button size="sm" variant="outline" onClick={() => onEntry(item.sourceId!)}>
              Editar
            </Button>
          ) : null
        }
      />
      <ReviewGroup
        title="Ordens de compra sem confirmação de pagamento"
        hint={
          hasBalance
            ? "O prazo padrão já passou. Já foram pagas antes do último saldo?"
            : "O prazo padrão já passou. Informe o saldo para poder marcá-las como pagas."
        }
        items={unconfirmed}
        headerAction={
          canWrite && hasBalance && unconfirmed.length > 1 ? (
            <Button
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => void handleMarkPaid(unconfirmed)}
            >
              Já paguei todas
            </Button>
          ) : null
        }
        action={(item) => (
          <span className="flex gap-2">
            {canWrite && hasBalance ? (
              <Button
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => void handleMarkPaid([item])}
              >
                Já paguei
              </Button>
            ) : null}
            {planButton(item)}
          </span>
        )}
      />
      <ReviewGroup
        title="Sem data de pagamento"
        hint="Contratos de empreiteiro e saldos de OC que ainda não têm parcela."
        items={undated}
        action={planButton}
      />
      {count > items.length ? (
        <p className="text-xs text-slate-500">
          Mostrando os {items.length} maiores de {count}.
        </p>
      ) : null}
    </div>
  );
}

function ReviewGroup({
  title,
  hint,
  items,
  action,
  headerAction,
}: {
  title: string;
  hint: string;
  items: CashReviewItem[];
  action: (item: CashReviewItem) => React.ReactNode;
  headerAction?: React.ReactNode;
}) {
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  const total = items.reduce((sum, item) => sum + item.amountCents, 0);
  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            {title} <span className="font-normal text-slate-500">· {formatCurrency(total)}</span>
          </h3>
          <p className="text-xs text-slate-500">{hint}</p>
        </div>
        {headerAction}
      </div>
      <ul className="mt-1 divide-y divide-slate-100">
        {(all ? items : items.slice(0, SHOWN)).map((item, index) => (
          <CashItemLine
            key={`${item.sourceId ?? item.kind}-${index}`}
            item={item}
            day={item.dueOn}
            action={action(item)}
          />
        ))}
      </ul>
      {!all && items.length > SHOWN ? (
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          Ver todos ({items.length})
        </Button>
      ) : null}
    </div>
  );
}
