import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatServiceOrderNumber } from "@rlpapp/shared/manutencao/serviceOrders";
import { useMutation, useQuery } from "convex/react";

import type { ServiceOrderDetail } from "@/lib/engenharia/service-orders";
import { reportMessage, reportUrl } from "@/lib/engenharia/visit-report";
import { runWithToast } from "@/lib/errors";

import { SendToCustomerDialog, type CustomerDelivery } from "./send-to-customer-dialog";

/** Envio do relatório da visita, pelo link que abre sem login. */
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

  async function prepare() {
    const url = reportUrl(window.location.origin, await createLink({ orderId }));
    return { url, message: reportMessage(order, url) };
  }

  async function handleSent({ channel, to }: CustomerDelivery) {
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

  return (
    <SendToCustomerDialog
      title="Enviar o relatório ao cliente"
      subject={`Relatório da visita ${formatServiceOrderNumber(order.number)} · RLP Engenharia`}
      delivery={delivery}
      prepare={prepare}
      onSent={handleSent}
      onRevoke={handleRevoke}
      onClose={onClose}
    />
  );
}
