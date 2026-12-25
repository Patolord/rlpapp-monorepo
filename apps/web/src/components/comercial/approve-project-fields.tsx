import { api } from "@rlpapp/backend/convex/_generated/api";
import { useMutation } from "convex/react";
import { Loader2, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PurchaseOrderProjectPicker } from "@/components/compras/purchase-order-project-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCan } from "@/hooks/use-can";
import { usePackedQuery } from "@/hooks/use-packed-query";
import type { ApprovalForm } from "@/lib/comercial/approval-form";
import { getErrorMessage } from "@/lib/errors";

import type { Proposal } from "./labels";

/** Obra nova, com o que o orçamento já diz, ou uma que já existe. */
export function ApproveProjectFields({
  form,
  change,
  proposal,
}: {
  form: ApprovalForm;
  change: (patch: Partial<ApprovalForm>) => void;
  proposal: Proposal;
}) {
  if (proposal.projectId) {
    return (
      <p className="text-sm">
        O orçamento já está na obra <strong>{proposal.projectName}</strong>, e a aprovação vai para
        ela.
      </p>
    );
  }
  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 text-sm font-semibold">Obra</legend>
      <div className="flex gap-2">
        {(["new", "existing"] as const).map((target) => (
          <Button
            key={target}
            type="button"
            size="sm"
            variant={form.target === target ? "default" : "outline"}
            aria-pressed={form.target === target}
            onClick={() => change({ target })}
          >
            {target === "new" ? "Obra nova" : "Obra que já existe"}
          </Button>
        ))}
      </div>
      {form.target === "existing" ? (
        <div className="space-y-1.5">
          <Label htmlFor="approve-project">Qual obra</Label>
          <PurchaseOrderProjectPicker
            id="approve-project"
            value={form.projectId}
            onChange={(projectId) => change({ projectId, parentContractId: "" })}
          />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
          <div className="space-y-1.5">
            <Label htmlFor="approve-name">Nome da obra</Label>
            <Input
              id="approve-name"
              value={form.name}
              onChange={(event) => change({ name: event.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="approve-number">Número da obra</Label>
            <Input
              id="approve-number"
              inputMode="numeric"
              className="tabular-nums"
              value={form.legacyNumber}
              onChange={(event) => change({ legacyNumber: event.target.value })}
            />
          </div>
          <CustomerField form={form} change={change} budgetClient={proposal.client} />
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="approve-address">Endereço (opcional)</Label>
            <Input
              id="approve-address"
              placeholder="Rua, número, bairro e cidade"
              value={form.address}
              onChange={(event) => change({ address: event.target.value })}
            />
          </div>
        </div>
      )}
    </fieldset>
  );
}

function CustomerField({
  form,
  change,
  budgetClient,
}: {
  form: ApprovalForm;
  change: (patch: Partial<ApprovalForm>) => void;
  budgetClient: string | null;
}) {
  const customers = usePackedQuery(api.customers.listOptions, {});
  const createCustomer = useMutation(api.customers.create);
  const canCreate = useCan("cadastros.write");
  const [creating, setCreating] = useState(false);
  const missing = budgetClient && !form.customerId && customers !== undefined;

  async function registerClient(name: string) {
    setCreating(true);
    try {
      change({ customerId: await createCustomer({ name }) });
      toast.success(`${name} cadastrado`);
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível cadastrar o cliente"));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-1.5 sm:col-span-2">
      <Label htmlFor="approve-customer">Cliente</Label>
      <Select
        value={form.customerId || null}
        items={Object.fromEntries((customers ?? []).map(({ _id, name }) => [_id, name]))}
        onValueChange={(customerId) => change({ customerId: customerId ?? "" })}
      >
        <SelectTrigger id="approve-customer" className="w-full [&>span]:flex-1 [&>span]:text-left">
          <SelectValue placeholder={customers ? "Selecione um cliente" : "Carregando…"} />
        </SelectTrigger>
        <SelectContent>
          {(customers ?? []).map((customer) => (
            <SelectItem key={customer._id} value={customer._id}>
              {customer.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {missing ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>“{budgetClient}”, do orçamento, não está no cadastro com esse nome.</span>
          {canCreate ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={creating}
              onClick={() => void registerClient(budgetClient)}
            >
              {creating ? <Loader2 className="animate-spin" /> : <UserPlus />}
              Cadastrar
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
