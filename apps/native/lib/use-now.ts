import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { AppState } from "react-native";

const MINUTE_MS = 60_000;

/**
 * Hora atual, para o dia e o tempo de atendimento: refeita a cada minuto com a
 * tela aberta e ao voltar para ela ou para o app (a aba fica montada de um dia
 * para o outro).
 */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useFocusEffect(
    useCallback(() => {
      const refresh = () => setNow(Date.now());
      refresh();
      const timer = setInterval(refresh, MINUTE_MS);
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") refresh();
      });
      return () => {
        clearInterval(timer);
        subscription.remove();
      };
    }, [])
  );
  return now;
}
