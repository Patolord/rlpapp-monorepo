import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatServiceOrderNumber } from "@rlpapp/shared/manutencao/serviceOrders";
import { LoadingState } from "@rlpapp/ui/web";
import { useMutation, useQuery } from "convex/react";
import { Check, Copy, ExternalLink, Mail, MessageCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { shortDateTime, type ServiceOrderDetail } from "@/lib/engenharia/service-orders";
import {
  mailtoUrl,
  reportMessage,
  reportUrl,
  whatsAppNumber,
  whatsAppUrl,
} from "@/lib/engenharia/visit-report";
import { getErrorMessage, runWithToast } from "@/lib/errors";

const CHANNEL_LABELS = { whatsapp: "WhatsApp", email: "e-mail" } as const;
type Opened = { channel: keyof typeof CHANNEL_LABELS; to: string };

/**
 * Prepara a mensagem do relatório e abre o WhatsApp ou o e-mail com ela. O
 * envio é da pessoa, então "enviado" é ela quem marca.
 */
export function CustomerReportDialog({
  order,
  onClose,
}: {
  order: ServiceOrderDetail;
  onClose: () => void;
}) {
  const orderId = order._id;
  const delivery = useQuery(api.visitReports.delivery, { orderId });
  const createLink = useMutation(api.visitReports.createLink);
  const revokeLink = useMutation(api.visitReports.revokeLink);
  const markSent = useMutation(api.visitReports.markSent);
  const [url, setUrl] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [opened, setOpened] = useState<Opened | null>(null);

  // O link nasce ao abrir a janela: no clique, o navegador bloquearia a aba do WhatsApp.
  useEffect(() => {
    let current = true;
    createLink({ orderId })
      .then((token) => {
        if (!current) return;
        const link = reportUrl(window.location.origin, token);
        setUrl(link);
        setMessage(reportMessage(order, link));
      })
      .catch((error: unknown) => {
        if (!current) return;
        toast.error(getErrorMessage(error, "Não foi possível criar o link do relatório"));
        onClose();
      });
    return () => {
      current = false;
    };
    // Só ao abrir: refazer apagaria o que a pessoa já escreveu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  async function handleSent({ channel, to }: Opened) {
    const ok = await runWithToast(
      () => markSent({ orderId, channel, to }),
      "Relatório marcado como enviado",
      "Não foi possível marcar como enviado"
    );
    if (ok) onClose();
  }

  async function handleRevoke() {
    const ok = await runWithToast(
      () => revokeLink({ orderId }),
      "Link desativado: quem o recebeu não abre mais o relatório",
      "Não foi possível desativar o link"
    );
    if (ok) onClose();
  }

  const subject = `Relatório da visita ${formatServiceOrderNumber(order.number)} · RLP Engenharia`;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Enviar o relatório ao cliente</DialogTitle>
          <DialogDescription>
            Revise a mensagem e escolha para quem mandar. Nada sai sozinho: o envio é seu, no
            WhatsApp ou no e-mail que abrir.
          </DialogDescription>
        </DialogHeader>
        {delivery === undefined || url === null ? (
          <LoadingState />
        ) : (
          <div className="space-y-4">
            {delivery.sent ? (
              <p className="rounded-lg border bg-muted px-3 py-2 text-sm">
                Já enviado por {delivery.sent.byName} em {shortDateTime(delivery.sent.at)}, por{" "}
                {CHANNEL_LABELS[delivery.sent.channel]}
                {delivery.sent.to ? `, para ${delivery.sent.to}` : null}.
              </p>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="report-message">Mensagem</Label>
              <Textarea
                id="report-message"
                rows={8}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  <ExternalLink />
                  Ver como o cliente vê
                </a>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void navigator.clipboard.writeText(message).then(
                      () => toast.success("Mensagem copiada"),
                      () => toast.error("Não foi possível copiar")
                    )
                  }
                >
                  <Copy />
                  Copiar
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Para quem</p>
              {delivery.recipients.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Este cliente não tem telefone nem e-mail no cadastro. Copie a mensagem ou complete
                  o cadastro dele.
                </p>
              ) : (
                <ul className="divide-y rounded-lg border">
                  {delivery.recipients.map(({ name, role, phone, email }, index) => {
                    const number = phone ? whatsAppNumber(phone) : null;
                    return (
                      <li
                        key={index}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                      >
                        <div className="min-w-0 text-sm">
                          <p className="truncate font-medium">{name}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {[role, phone, email].filter(Boolean).join(" · ")}
                          </p>
                        </div>
                        <div className="flex gap-2">
                          {number ? (
                            <a
                              href={whatsAppUrl(number, message)}
                              target="_blank"
                              rel="noreferrer"
                              className={buttonVariants({ size: "sm" })}
                              onClick={() => setOpened({ channel: "whatsapp", to: name })}
                            >
                              <MessageCircle />
                              WhatsApp
                            </a>
                          ) : null}
                          {email ? (
                            <a
                              href={mailtoUrl(email, subject, message)}
                              className={buttonVariants({ size: "sm", variant: "outline" })}
                              onClick={() => setOpened({ channel: "email", to: name })}
                            >
                              <Mail />
                              E-mail
                            </a>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}
        <DialogFooter className="sm:justify-between">
          <Button variant="ghost" disabled={url === null} onClick={() => void handleRevoke()}>
            Desativar o link
          </Button>
          {opened ? (
            <Button onClick={() => void handleSent(opened)}>
              <Check />
              Já enviei para {opened.to}
            </Button>
          ) : (
            <Button variant="outline" onClick={onClose}>
              Fechar
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
