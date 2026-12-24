import { useClerk } from "@clerk/expo";
import { api } from "@rlpapp/backend/convex/_generated/api";
import { useMutation } from "convex/react";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ConfirmDialog } from "@/components/ui";
import { endLocationSharingOnSignOut } from "@/lib/location-sharing";
import type { CurrentUser } from "@/lib/profile";
import { listPendingPunches } from "@/lib/punch-queue";
import { unregisterStoredToken } from "@/lib/push";
import { usePendingCount } from "@/lib/use-pending-records";

/** Sair da conta: avisa do que ainda não subiu e limpa o que é da pessoa no aparelho. */
export function useSignOut(user: CurrentUser) {
  const router = useRouter();
  const { signOut } = useClerk();
  const unregisterPush = useMutation(api.notifications.unregisterPushToken);
  const stopLocationSharing = useMutation(api.timeClockLocation.stop);
  const pendingRecords = usePendingCount(user.clerkId);
  const [confirm, setConfirm] = useState<null | { pending: number }>(null);
  const [leaving, setLeaving] = useState(false);

  async function askSignOut() {
    const punches = await listPendingPunches(user.clerkId).catch(() => []);
    setConfirm({ pending: pendingRecords + punches.length });
  }

  async function doSignOut() {
    setLeaving(true);
    try {
      // Localização em serviço: para a leitura e apaga o token antes de sair.
      await endLocationSharingOnSignOut(stopLocationSharing);
      await unregisterStoredToken(unregisterPush);
      await signOut();
      router.replace("/");
    } finally {
      setLeaving(false);
      setConfirm(null);
    }
  }

  const dialog = (
    <ConfirmDialog
      open={confirm !== null}
      title={confirm && confirm.pending > 0 ? `Sair com ${confirm.pending} ${confirm.pending === 1 ? "item" : "itens"} na fila?` : "Sair da conta?"}
      description={
        confirm && confirm.pending > 0
          ? "Eles ainda não foram enviados. Se sair agora, ficam guardados neste aparelho e só vão quando você entrar de novo com internet."
          : "Você vai precisar entrar de novo com usuário e senha."
      }
      confirmLabel="Sair"
      destructive
      busy={leaving}
      onCancel={() => setConfirm(null)}
      onConfirm={() => void doSignOut()}
    />
  );

  return { askSignOut: () => void askSignOut(), dialog };
}
