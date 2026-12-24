import { api } from "@rlpapp/backend/convex/_generated/api";
import { useConvexAuth, useMutation } from "convex/react";
import * as Notifications from "expo-notifications";
import { useRouter, type Href } from "expo-router";
import { useEffect, useRef } from "react";

import { UNAVAILABLE_HREF, openNotificationTarget } from "@/lib/notifications";
import { useProfile } from "@/lib/profile";
import { isPunchReminder } from "@/lib/punch-reminders";
import { parseNotificationData, registerAfterLogin } from "@/lib/push";

/**
 * Depois do login: pede permissão, registra o token Expo no backend e abre o
 * aviso tocado (incluindo o que acordou o app).
 *
 * No Android o push ainda não chega: faltam o `google-services.json` em
 * `app.json` (`android.googleServicesFile`) e a chave de serviço FCM V1 no EAS.
 * Até lá o aviso fica só no sino.
 */
export function PushRegistration() {
  const { isAuthenticated } = useConvexAuth();
  const register = useMutation(api.notifications.registerPushToken);
  const markRead = useMutation(api.notifications.markRead);
  const me = useProfile();
  const profile = me ? me.profile : null;
  const router = useRouter();
  const pending = useRef<Notifications.NotificationResponse | null>(null);
  const seen = useRef<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated) return;
    void registerAfterLogin(register);
  }, [isAuthenticated, register]);

  useEffect(() => {
    function open(response: Notifications.NotificationResponse) {
      const id = response.notification.request.identifier;
      if (seen.current === id) return;
      if (!profile) {
        pending.current = response;
        return;
      }
      seen.current = id;
      pending.current = null;
      const data = response.notification.request.content.data as Record<string, unknown>;
      void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
      // Lembrete local do ponto: abre a tela de marcação.
      if (isPunchReminder(data)) {
        router.push((profile === "tecnico" ? "/campo/ponto" : "/(tabs)/ponto") as Href);
        return;
      }
      const payload = parseNotificationData(data);
      if (payload) {
        void markRead({ notificationId: payload.notificationId }).catch(() => undefined);
      }
      if (!payload) {
        router.push(UNAVAILABLE_HREF);
        return;
      }
      openNotificationTarget(router, payload.target, payload.params, profile);
    }

    if (pending.current) open(pending.current);

    const sub = Notifications.addNotificationResponseReceivedListener(open);
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) open(response);
    });
    return () => sub.remove();
  }, [profile, markRead, router]);

  return null;
}
