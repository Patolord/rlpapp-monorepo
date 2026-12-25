import { api } from "@rlpapp/backend/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { Loader2 } from "lucide-react";
import { useState } from "react";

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
import type { CustomerPage } from "@/lib/engenharia/customer-page";
import { runWithToast } from "@/lib/errors";

const UNKNOWN = "nao-sei";

/** Pedido de atendimento feito pelo cliente. Chega ao escritório, que agenda ou responde. */
export function RequestDialog({
  token,
  sites,
  initialSiteId,
  onSent,
  onClose,
}: {
  token: string;
  sites: CustomerPage["sites"];
  initialSiteId: string | undefined;
  onSent: () => void;
  onClose: () => void;
}) {
  const send = useMutation(api.customerPages.request);
  const [siteId, setSiteId] = useState(initialSiteId);
  const [equipmentKey, setEquipmentKey] = useState(UNKNOWN);
  const [text, setText] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [sending, setSending] = useState(false);

  const needsSite = sites.length > 1;
  const equipment = useQuery(
    api.customerPages.equipment,
    needsSite && !siteId ? "skip" : { token, siteId }
  );
  const siteItems = sites.map((site) => ({ value: site._id as string, label: site.name }));
  const equipmentItems = [
    { value: UNKNOWN, label: "Não sei ou não é um aparelho" },
    ...(equipment?.items ?? []).map((item) => ({
      value: item.key,
      label: [item.tag, item.description, item.environment].filter(Boolean).join(" · "),
    })),
  ];
  const ready =
    text.trim() !== "" &&
    contactName.trim() !== "" &&
    contactPhone.trim() !== "" &&
    (!needsSite || siteId !== undefined);

  async function handleSend() {
    setSending(true);
    const ok = await runWithToast(
      () =>
        send({
          token,
          siteId,
          text,
          contactName,
          contactPhone,
          equipmentKey: equipmentKey === UNKNOWN ? undefined : equipmentKey,
        }),
      "Pedido enviado. A RLP vai entrar em contato.",
      "Não foi possível enviar o pedido"
    );
    setSending(false);
    if (ok) onSent();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Pedir atendimento</DialogTitle>
          <DialogDescription>
            A equipe da RLP lê o pedido e agenda a visita ou responde aqui na página. Se for
            urgente, fale pelo WhatsApp.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSend();
          }}
        >
          {needsSite ? (
            <div className="space-y-2">
              <Label htmlFor="request-site">Local</Label>
              <Select
                value={siteId ?? ""}
                onValueChange={(value) => {
                  setSiteId(value);
                  setEquipmentKey(UNKNOWN);
                }}
              >
                <SelectTrigger id="request-site">
                  <SelectValue className="text-left" placeholder="Escolha o local" />
                </SelectTrigger>
                <SelectContent>
                  {siteItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {equipmentItems.length > 1 ? (
            <div className="space-y-2">
              <Label htmlFor="request-equipment">Equipamento</Label>
              <Select
                value={equipmentKey}
                onValueChange={setEquipmentKey}
              >
                <SelectTrigger id="request-equipment">
                  <SelectValue className="text-left" />
                </SelectTrigger>
                <SelectContent>
                  {equipmentItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="request-text">O que está acontecendo</Label>
            <Textarea
              id="request-text"
              rows={4}
              maxLength={1000}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="Ex.: o ar da recepção liga, mas não gela desde ontem"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="request-name">Seu nome</Label>
              <Input
                id="request-name"
                autoComplete="name"
                maxLength={80}
                value={contactName}
                onChange={(event) => setContactName(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="request-phone">Telefone com DDD</Label>
              <Input
                id="request-phone"
                type="tel"
                autoComplete="tel"
                maxLength={30}
                value={contactPhone}
                onChange={(event) => setContactPhone(event.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={sending} onClick={onClose}>
              Voltar
            </Button>
            <Button type="submit" disabled={sending || !ready}>
              {sending ? <Loader2 className="animate-spin" /> : null}
              Enviar pedido
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
