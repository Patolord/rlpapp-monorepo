import { useAuth } from "@clerk/expo";
import { api } from "@rlpapp/backend/convex/_generated/api";
import { can } from "@rlpapp/shared/auth/permissions";
import type { ServiceOrderType } from "@rlpapp/shared/manutencao/serviceOrders";
import { useRouter, type Href } from "expo-router";
import { useRef, useState } from "react";

import { useToast } from "@/components/ui";
import { getErrorMessage } from "@/lib/errors";
import { useProfile } from "@/lib/profile";
import { defaultFormFor, toVisitForm } from "@/lib/service-visit-form";
import { newVisitClientId, startVisit, type OpenServiceOrder, type ServiceVisit } from "@/lib/service-visits";
import { useCachedQuery } from "@/lib/use-cached-query";
import { readVisitPoint } from "@/lib/visit-point";

/** Só quem atende OS consulta a agenda; o escritório chega aqui por um aviso. */
function useServesOrders(): boolean {
  const me = useProfile();
  return me ? can(me.user, "ordens.campo") : false;
}

/** Agenda do técnico, com cópia no aparelho para abrir sem sinal. */
export function useFieldAgenda() {
  const { userId } = useAuth();
  const serves = useServesOrders();
  return useCachedQuery(
    userId && serves ? `os-agenda:${userId}` : null,
    api.serviceOrdersField.agenda,
    serves ? { packed: 1 } : "skip"
  );
}

/** Clientes e formulários, com cópia no aparelho para abrir uma OS sem sinal. */
export function useFieldCatalog() {
  const { userId } = useAuth();
  const serves = useServesOrders();
  return useCachedQuery(
    userId && serves ? `os-catalogo:${userId}` : null,
    api.serviceOrdersField.catalog,
    serves ? { packed: 1 } : "skip"
  );
}

export type NewOrder = Pick<ServiceVisit, "customerId" | "customerName" | "siteId" | "siteName" | "address"> & { type: ServiceOrderType };

/**
 * Check-in: marca hora e posição, guarda a visita no aparelho e abre o preenchimento.
 * `replace` tira da pilha a tela de onde veio (detalhe, OS nova); a tela inicial usa `push`.
 */
export function useStartVisit(open: "replace" | "push" = "replace") {
  const { userId } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const { data: catalog } = useFieldCatalog();
  const [starting, setStarting] = useState(false);
  // Dois toques seguidos não abrem duas visitas.
  const busy = useRef(false);

  async function run(begin: (user: string) => Promise<ServiceVisit>, leave?: () => void) {
    if (busy.current || !userId) return;
    busy.current = true;
    setStarting(true);
    try {
      const visit = await begin(userId);
      if (!visit.checkInSent && visit.checkIn.lat === undefined) {
        toast.show("Check-in feito sem a localização.");
      }
      leave?.();
      router[open](`/os/visita/${visit.clientId}` as Href);
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível guardar o check-in no aparelho."));
    } finally {
      busy.current = false;
      setStarting(false);
    }
  }

  function startOrder(order: OpenServiceOrder) {
    return run(async (user) =>
      startVisit({
        // Visita já iniciada em outro aparelho: continua a mesma, com o check-in de lá.
        clientId: order.clientId ?? newVisitClientId(),
        checkIn: order.clientId && order.checkIn ? order.checkIn : await readVisitPoint(),
        checkInSent: order.clientId !== null,
        userId: user,
        orderId: order._id,
        orderNumber: order.number,
        type: order.type,
        customerId: order.customerId ?? undefined,
        customerName: order.customerName,
        siteId: order.siteId ?? undefined,
        siteName: order.siteName ?? undefined,
        address: order.address ?? undefined,
        description: order.description ?? undefined,
        formFixed: order.form !== null,
        // A agenda traz a versão que o escritório escolheu, mesmo que já arquivada.
        form: order.form ? toVisitForm(order.form) : defaultFormFor(catalog?.forms ?? [], order.type),
        pmoc: order.pmoc ?? undefined,
      })
    );
  }

  function startNew(order: NewOrder) {
    // A busca e a tela do cliente saem da pilha: voltar da visita leva à agenda.
    const leave = () => {
      if (router.canDismiss()) router.dismissAll();
    };
    return run(
      async (user) =>
        startVisit({
          ...order,
          clientId: newVisitClientId(),
          userId: user,
          checkIn: await readVisitPoint(),
          checkInSent: false,
          form: defaultFormFor(catalog?.forms ?? [], order.type),
        }),
      leave
    );
  }

  return { starting, startOrder, startNew };
}
