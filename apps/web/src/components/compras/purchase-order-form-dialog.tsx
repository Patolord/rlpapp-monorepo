import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { DISCIPLINE_LABELS, DISCIPLINES } from "@rlpapp/shared/compras/disciplines";
import {
  PURCHASE_ORDER_BILLING_LABELS,
  PURCHASE_ORDER_BILLINGS,
  PURCHASE_ORDER_DELIVERY_LOCATION_LABELS,
  PURCHASE_ORDER_DELIVERY_LOCATIONS,
  PURCHASE_ORDER_STATUS_LABELS,
} from "@rlpapp/shared/compras/purchaseOrders";
import { useMutation, useQuery } from "convex/react";
import { Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { PurchaseOrderPdfFields } from "@/components/compras/purchase-order-pdf-fields";
import { PurchaseOrderProjectPicker } from "@/components/compras/purchase-order-project-picker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useUploadPurchaseOrderPdf } from "@/hooks/use-upload-purchase-order-pdf";
import {
  emptyPurchaseOrderForm,
  parsePurchaseOrderForm,
  purchaseOrderFormFromOrder,
  toCreateArgs,
  toUpdatePatch,
  type PurchaseOrderFormSource,
  type PurchaseOrderFormValues,
} from "@/lib/compras/purchase-order-form";
import { getErrorMessage } from "@/lib/errors";
import type { OrderDraft } from "@/lib/compras/shopping-list";
import { toDateInput } from "@/lib/quote-weeks";

/** Valor do Select para "fornecedor fora do cadastro". */
const UNREGISTERED_SUPPLIER = "__unregistered__";

export type EditablePurchaseOrder = PurchaseOrderFormSource & {
  _id: Id<"purchaseOrders">;
  pdfUrl: string | null;
};

/**
 * Emissão ou edição (com a OC) de uma ordem de compra. A OC nova sai na obra
 * informada (aba Compras da obra) ou, sem ela, na obra escolhida no próprio
 * formulário (Compras → Ordens de compra). O status da OC emitida muda pelas
 * ações do detalhe, não por aqui.
 */
export function PurchaseOrderFormDialog({
  open,
  onOpenChange,
  projectId,
  order,
  draft,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Obra da OC nova (ignorado na edição); sem ela, o formulário pede a obra. */
  projectId?: Id<"projects">;
  order?: EditablePurchaseOrder;
  /** OC nova a partir da lista de compras: já preenchida, e baixa os itens de lá. */
  draft?: OrderDraft;
  onCreated?: (purchaseOrderId: Id<"purchaseOrders">) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{order ? `Editar OC ${order.number}` : "Nova OC"}</DialogTitle>
          <DialogDescription>
            {order
              ? "Autorização, entrega e nota fiscal mudam pelas ações da OC."
              : draft
                ? `Compra ${draft.lines.length === 1 ? "1 item" : `${draft.lines.length} itens`} da lista. O valor é o custo orçado: troque pelo que o fornecedor fechou.`
                : "Deixe o número em branco para o app dar o próximo da sequência."}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <PurchaseOrderForm
            projectId={projectId}
            order={order}
            draft={draft}
            onDone={(purchaseOrderId) => {
              onOpenChange(false);
              if (!order && purchaseOrderId) onCreated?.(purchaseOrderId);
            }}
            onCancel={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PurchaseOrderForm({
  projectId,
  order,
  draft,
  onDone,
  onCancel,
}: {
  projectId?: Id<"projects">;
  order?: EditablePurchaseOrder;
  draft?: OrderDraft;
  onDone: (purchaseOrderId?: Id<"purchaseOrders">) => void;
  onCancel: () => void;
}) {
  const suppliers = useQuery(api.suppliers.listOptions, {});
  const createOrder = useMutation(api.purchaseOrders.create);
  const updateOrder = useMutation(api.purchaseOrders.update);
  const uploadOrderPdf = useUploadPurchaseOrderPdf();

  const [initial] = useState<PurchaseOrderFormValues>(() =>
    order
      ? purchaseOrderFormFromOrder(order)
      : { ...emptyPurchaseOrderForm(toDateInput(Date.now())), ...draft?.values }
  );
  const [form, setForm] = useState(initial);
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [chosenProjectId, setChosenProjectId] = useState<Id<"projects"> | null>(null);
  const choosesProject = !order && !projectId;
  const set = (patch: Partial<PurchaseOrderFormValues>) => setForm((f) => ({ ...f, ...patch }));

  async function attachPdf(purchaseOrderId: Id<"purchaseOrders">, number: string) {
    if (!file) return;
    try {
      await uploadOrderPdf(purchaseOrderId, file);
    } catch (error) {
      toast.error(
        `OC ${number} salva, mas o PDF não foi anexado: ${getErrorMessage(error, "falha no envio")}`
      );
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = parsePurchaseOrderForm(form);
    if (!parsed.ok) {
      toast.error(parsed.error);
      return;
    }
    const targetProjectId = projectId ?? chosenProjectId;
    if (!order && !targetProjectId) {
      toast.error("Escolha a obra da OC");
      return;
    }
    setSaving(true);
    try {
      if (order) {
        const before = parsePurchaseOrderForm(initial);
        const patch = toUpdatePatch(before.ok ? before.value : null, parsed.value);
        let warnings: string[] = [];
        if (Object.keys(patch).length > 0) {
          ({ warnings } = await updateOrder({ purchaseOrderId: order._id, ...patch }));
        }
        await attachPdf(order._id, patch.number ?? order.number);
        toast.success(`OC ${patch.number ?? order.number} salva`);
        for (const warning of warnings) toast.warning(warning);
        onDone(order._id);
      } else {
        if (!targetProjectId) return;
        const result = await createOrder({
          projectId: targetProjectId,
          ...toCreateArgs(parsed.value),
          lines: draft?.lines,
        });
        await attachPdf(result.purchaseOrderId, result.number);
        toast.success(`OC ${result.number} emitida`);
        for (const warning of result.warnings) toast.warning(warning);
        onDone(result.purchaseOrderId);
      }
    } catch (error) {
      toast.error(getErrorMessage(error, order ? "Erro ao salvar a OC" : "Erro ao emitir a OC"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {choosesProject ? (
        <div className="space-y-1.5">
          <Label htmlFor="po-project">Obra</Label>
          <PurchaseOrderProjectPicker
            id="po-project"
            value={chosenProjectId}
            onChange={setChosenProjectId}
          />
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="po-number">Número</Label>
          <Input
            id="po-number"
            placeholder={order ? undefined : "Automático"}
            value={form.number}
            onChange={(e) => set({ number: e.target.value })}
            className="tabular-nums"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="po-issued">Emissão</Label>
          <Input
            id="po-issued"
            type="date"
            required
            value={form.issuedAt}
            onChange={(e) => set({ issuedAt: e.target.value })}
          />
        </div>
        {order ? null : (
          <div className="space-y-1.5">
            <Label>Status inicial</Label>
            <Select
              value={form.status}
              onValueChange={(v) => set({ status: v as PurchaseOrderFormValues["status"] })}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="awaiting_authorization">
                  {PURCHASE_ORDER_STATUS_LABELS.awaiting_authorization}
                </SelectItem>
                <SelectItem value="draft">{PURCHASE_ORDER_STATUS_LABELS.draft}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Fornecedor</Label>
          <Select
            value={form.supplierId || UNREGISTERED_SUPPLIER}
            onValueChange={(v) =>
              set({ supplierId: !v || v === UNREGISTERED_SUPPLIER ? "" : v })
            }
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder={suppliers === undefined ? "Carregando…" : "Selecionar…"} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNREGISTERED_SUPPLIER}>Fora do cadastro (digitar o nome)</SelectItem>
              {(suppliers ?? []).map((s) => (
                <SelectItem key={s._id} value={s._id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {form.supplierId ? null : (
            <Input
              aria-label="Nome do fornecedor"
              placeholder="Nome do fornecedor como está na OC"
              value={form.supplierNameRaw}
              onChange={(e) => set({ supplierNameRaw: e.target.value })}
            />
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="po-discipline">Disciplina</Label>
          <Select
            value={form.discipline}
            onValueChange={(v) =>
              set({ discipline: (v ?? "") as PurchaseOrderFormValues["discipline"] })
            }
          >
            <SelectTrigger id="po-discipline" className="w-full">
              <SelectValue placeholder="Selecionar…" />
            </SelectTrigger>
            <SelectContent>
              {DISCIPLINES.map((discipline) => (
                <SelectItem key={discipline} value={discipline}>
                  {DISCIPLINE_LABELS[discipline]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {order?.discipline && !form.discipline ? (
            <p className="text-xs text-muted-foreground">
              Na planilha: “{order.discipline}”. Escolha a disciplina da lista.
            </p>
          ) : null}
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="po-description">Descrição</Label>
        <Input
          id="po-description"
          placeholder="O que está sendo comprado"
          value={form.description}
          onChange={(e) => set({ description: e.target.value })}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <div className="space-y-1.5">
          <Label htmlFor="po-amount">Valor (R$)</Label>
          <Input
            id="po-amount"
            inputMode="decimal"
            required
            placeholder="0,00"
            value={form.amount}
            onChange={(e) => set({ amount: e.target.value })}
            className="tabular-nums"
          />
        </div>
        <div className="space-y-1.5">
          <Label>Faturamento</Label>
          <Select
            value={form.billing}
            onValueChange={(v) => set({ billing: (v ?? "") as PurchaseOrderFormValues["billing"] })}
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Não informado" />
            </SelectTrigger>
            <SelectContent>
              {PURCHASE_ORDER_BILLINGS.map((billing) => (
                <SelectItem key={billing} value={billing}>
                  {PURCHASE_ORDER_BILLING_LABELS[billing]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Local de entrega</Label>
          <Select
            value={form.deliveryLocation}
            onValueChange={(v) =>
              set({ deliveryLocation: (v ?? "") as PurchaseOrderFormValues["deliveryLocation"] })
            }
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Não informado" />
            </SelectTrigger>
            <SelectContent>
              {PURCHASE_ORDER_DELIVERY_LOCATIONS.map((location) => (
                <SelectItem key={location} value={location}>
                  {PURCHASE_ORDER_DELIVERY_LOCATION_LABELS[location]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="po-expected">Previsão de entrega</Label>
          <Input
            id="po-expected"
            type="date"
            value={form.expectedDeliveryAt}
            onChange={(e) => set({ expectedDeliveryAt: e.target.value })}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="po-notes">Observações</Label>
        <Textarea
          id="po-notes"
          rows={2}
          value={form.notes}
          onChange={(e) => set({ notes: e.target.value })}
        />
      </div>

      <div className="space-y-1.5">
        <p className="text-sm font-medium">PDF da OC</p>
        <PurchaseOrderPdfFields
          idPrefix="po-form"
          file={file}
          onFileChange={setFile}
          sharePointUrl={form.pdfSharePointUrl}
          onSharePointUrlChange={(value) => set({ pdfSharePointUrl: value })}
          hasStoredPdf={Boolean(order?.pdfUrl)}
        />
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancelar
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? <Loader2 className="animate-spin" /> : null}
          {order ? "Salvar OC" : "Emitir OC"}
        </Button>
      </DialogFooter>
    </form>
  );
}
