import { useAuth } from "@clerk/expo";
import { api } from "@rlpapp/backend/convex/_generated/api";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";

import { pickCurrentObra } from "@/lib/current-obra";
import { cacheFieldObra, cacheMyObras, getCachedMyObras, getLastFieldObra, setLastFieldObra } from "@/lib/field-cache";
import { pruneOfflineProjects } from "@/lib/field-documents";
import { useOnline } from "@/lib/use-online";

export type MyObra = FunctionReturnType<typeof api.technicianPortal.listMyProjects>[number];

/** Obras atribuídas ao técnico, com cópia no aparelho, e a obra em que ele está. */
export function useMyObras() {
  const online = useOnline();
  const { userId } = useAuth();
  const live = useQuery(api.technicianPortal.listMyProjects);
  const [cached, setCached] = useState<MyObra[] | null | undefined>(undefined);
  // `undefined` até ler do aparelho, para não piscar a lista antes da obra.
  const [lastId, setLastId] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    if (live !== undefined) {
      void cacheMyObras(live);
      for (const project of live) {
        void cacheFieldObra(project._id, { ...project, assigned: true });
      }
      // PDFs salvos de obras que saíram da lista (arquivadas ou acesso
      // revogado) não podem continuar neste aparelho.
      if (userId) void pruneOfflineProjects(userId, live.map((project) => project._id));
      return;
    }
    let alive = true;
    void getCachedMyObras<MyObra>().then((value) => {
      if (alive) setCached(value);
    });
    return () => {
      alive = false;
    };
  }, [live, userId]);

  // Relido ao voltar para a tela: a obra pode ter sido trocada por outro caminho.
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      void getLastFieldObra().then((value) => {
        if (alive) setLastId(value);
      });
      return () => {
        alive = false;
      };
    }, [])
  );

  const obras = live !== undefined ? live : online || cached == null ? undefined : cached;

  return {
    /** `undefined` enquanto carrega, ou sem sinal e sem cópia. */
    obras,
    fromCache: live === undefined && obras !== undefined,
    /** Sem sinal e sem cópia no aparelho. */
    unavailable: !online && live === undefined && cached === null,
    current: obras === undefined || lastId === undefined ? undefined : pickCurrentObra(obras, lastId),
    choose: async (projectId: string) => {
      setLastId(projectId);
      await setLastFieldObra(projectId);
    },
  };
}
