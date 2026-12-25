import { api } from "@rlpapp/backend/convex/_generated/api";
import { useQuery } from "convex/react";

import { SendToCustomerDialog } from "@/components/ordens-servico/send-to-customer-dialog";
import {
  customerPageMessage,
  customerPageUrl,
  type CustomerLinkRow,
} from "@/lib/engenharia/customer-page";

/** Envio do link da página do cliente. */
export function SendCustomerLinkDialog({
  link,
  token,
  onClose,
}: {
  link: CustomerLinkRow;
  token: string;
  onClose: () => void;
}) {
  const recipients = useQuery(api.customerLinks.recipients, { customerId: link.customerId });
  return (
    <SendToCustomerDialog
      title={`Enviar o link para ${link.label}`}
      subject={`Acompanhe a manutenção de ${link.siteName ?? link.customerName} · RLP Engenharia`}
      delivery={recipients && { sent: null, recipients }}
      prepare={async () => {
        const url = customerPageUrl(window.location.origin, token);
        return { url, message: customerPageMessage(link, url) };
      }}
      onSent={async () => onClose()}
      onClose={onClose}
    />
  );
}
