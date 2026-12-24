import { useEffect, useState } from "react";

import { minuteCutoff } from "@/lib/quote-weeks";

/**
 * O `now` das consultas de histórico de preços e das telas de OC, atualizado a
 * cada minuto e quando a aba volta ao primeiro plano (o navegador segura os
 * timers da aba em segundo plano): um preço lançado agora, por qualquer pessoa,
 * entra sem recarregar a página, um com horário futuro só entra quando a hora
 * dele chega, e a OC que passou do prazo aparece atrasada.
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
