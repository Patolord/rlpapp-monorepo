import { useCallback, useEffect, useState } from "react";

import {
  listPendingRecords,
  subscribeQueue,
  type PendingRecord,
} from "@/lib/offline-queue";
import { listPendingPunches, subscribePunchQueue, type PendingPunch } from "@/lib/punch-queue";
import { useServiceVisits } from "@/lib/use-service-visits";

/**
 * Registros da fila offline, atualizados sempre que a fila muda.
 * `undefined` enquanto a primeira leitura não terminou.
 */
export function usePendingRecords(): PendingRecord[] | undefined {
  const [records, setRecords] = useState<PendingRecord[] | undefined>(
    undefined
  );

  const refresh = useCallback(() => {
    listPendingRecords()
      .then(setRecords)
      .catch(() => setRecords((prev) => prev ?? []));
  }, []);

  useEffect(() => {
    refresh();
    const unsubscribe = subscribeQueue(refresh);
    return () => unsubscribe();
  }, [refresh]);

  return records;
}

/** Registros de campo e visitas de OS prontos no aparelho, esperando o envio. */
export function usePendingCount(clerkUserId: string | null | undefined): number {
  const records = usePendingRecords()?.length ?? 0;
  const visits = useServiceVisits(clerkUserId)?.filter((visit) => visit.finishedAt).length ?? 0;
  return records + visits;
}

/**
 * Marcações de ponto na fila do aparelho, só as do usuário que entrou (a fila
 * guarda o `userId` do Clerk de quem marcou).
 */
export function usePendingPunches(clerkUserId: string | null | undefined): PendingPunch[] | undefined {
  const [punches, setPunches] = useState<PendingPunch[] | undefined>(undefined);

  const refresh = useCallback(() => {
    if (!clerkUserId) {
      setPunches([]);
      return;
    }
    listPendingPunches(clerkUserId)
      .then(setPunches)
      .catch(() => setPunches((prev) => prev ?? []));
  }, [clerkUserId]);

  useEffect(() => {
    refresh();
    const unsubscribe = subscribePunchQueue(refresh);
    return () => unsubscribe();
  }, [refresh]);

  return punches;
}
