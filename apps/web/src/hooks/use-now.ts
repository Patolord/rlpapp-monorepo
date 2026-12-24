import { useEffect, useState } from "react";

import { minuteCutoff } from "@/lib/quote-weeks";

/**
 * O relógio das telas de preços e de OC, atualizado a cada minuto e quando a
 * aba volta ao primeiro plano (o navegador segura os timers da aba em segundo
 * plano). Não passe direto a uma consulta: cada minuto baixaria a resposta
 * inteira de novo. Para isso, `usePriceCutoff` ou `useDayNow`.
 */
export function useNow(): number {
  const [now, setNow] = useState(() => minuteCutoff(Date.now()));
  useEffect(() => {
    const refresh = () => setNow(minuteCutoff(Date.now()));
    // Aba escondida não refaz as consultas: ela se atualiza ao voltar.
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const timer = window.setInterval(onVisibility, 60 * 1000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  return now;
}
