import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ApprovalForm } from "@/lib/comercial/approval-form";
import { centsToAmountInput } from "@/lib/compras/purchase-order-form";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";

const NO_CONTRACT = "__none__";

/** O contrato que a aprovação cria: base na obra sem contrato, aditivo na que já tem. */
export function ApproveContractFields({
  form,
  change,
  baseContracts,
  materialsCents,
}: {
  form: ApprovalForm;
  change: (patch: Partial<ApprovalForm>) => void;
  baseContracts: { _id: Id<"contracts">; title: string }[];
  materialsCents: number | null;
}) {
  const hasBase = form.target === "existing" && baseContracts.length > 0;
  const createsContract = !hasBase || form.parentContractId !== "";
  const items = {
    [NO_CONTRACT]: "Já está no contrato da obra",
    ...Object.fromEntries(baseContracts.map(({ _id, title }) => [_id, `Aditivo de “${title}”`])),
  };
  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 text-sm font-semibold">Contrato</legend>
      {hasBase ? (
        <div className="space-y-1.5">
          <Label htmlFor="approve-parent">Esta venda</Label>
          <Select
            value={form.parentContractId || NO_CONTRACT}
            items={items}
            onValueChange={(value) =>
              change({ parentContractId: !value || value === NO_CONTRACT ? "" : value })
            }
          >
            <SelectTrigger id="approve-parent" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(items).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {createsContract ? (
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="approve-contract-number">Número (opcional)</Label>
            <Input
              id="approve-contract-number"
              value={form.contractNumber}
              onChange={(event) => change({ contractNumber: event.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="approve-signed">Assinatura</Label>
            <Input
              id="approve-signed"
              type="date"
              value={form.signedAt}
              onChange={(event) => change({ signedAt: event.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="approve-retention">Retenção (%)</Label>
            <Input
              id="approve-retention"
              inputMode="decimal"
              placeholder="Sem retenção"
              value={form.retention}
              onChange={(event) => change({ retention: event.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="approve-materials">Material (R$)</Label>
            <Input
              id="approve-materials"
              inputMode="decimal"
              className="tabular-nums"
              placeholder={
                materialsCents === null || form.materials ? "" : centsToAmountInput(materialsCents)
              }
              value={form.materials}
              onChange={(event) => change({ materials: event.target.value })}
            />
          </div>
          <p className="text-xs text-muted-foreground sm:col-span-4">
            Material é o teto das ordens de compra da obra. Em branco, vale a proporção do custo
            orçado; o resto do contrato é mão de obra.
          </p>
        </div>
      ) : null}
    </fieldset>
  );
}
