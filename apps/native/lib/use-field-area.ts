import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useSyncExternalStore } from "react";

import { fieldAreas, resolveFieldArea, type FieldArea } from "@/lib/field-area";
import { useProfile } from "@/lib/profile";

const KEY_PREFIX = "rlp-field-area:";

// Escolha por pessoa, em memória e no aparelho. Sem entrada = ainda não lida.
let saved: ReadonlyMap<string, string | null> = new Map();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function remember(userId: string, area: string | null): void {
  saved = new Map(saved).set(userId, area);
  for (const listener of listeners) listener();
}

async function load(userId: string): Promise<void> {
  const area = await AsyncStorage.getItem(KEY_PREFIX + userId).catch(() => null);
  // Uma escolha feita durante a leitura vale mais que a do aparelho.
  if (!saved.has(userId)) remember(userId, area);
}

/** Área em que o técnico está. `undefined` até ler o usuário e a escolha guardada. */
export function useFieldArea():
  | { area: FieldArea; areas: FieldArea[]; choose: (area: FieldArea) => void }
  | undefined {
  const me = useProfile();
  const userId = me?.user._id;
  const choices = useSyncExternalStore(subscribe, () => saved);

  useEffect(() => {
    if (userId && !saved.has(userId)) void load(userId);
  }, [userId]);

  if (!me || !userId || !choices.has(userId)) return undefined;
  return {
    area: resolveFieldArea(me.user, choices.get(userId) ?? null),
    areas: fieldAreas(me.user),
    choose: (area) => {
      remember(userId, area);
      // Sem gravar, a escolha vale até fechar o app.
      AsyncStorage.setItem(KEY_PREFIX + userId, area).catch(() => undefined);
    },
  };
}
