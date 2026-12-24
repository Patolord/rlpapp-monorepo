/**
 * Repete `load` enquanto a aba está à vista. Escondida, nenhum pedido sai; ao
 * voltar, atualiza na hora em vez de esperar o próximo intervalo.
 */
export function startPolling(load: () => void, intervalMs: number): () => void {
  const tick = () => {
    if (document.visibilityState !== "hidden") load();
  };
  let timer = window.setInterval(tick, intervalMs);
  const onVisibility = () => {
    if (document.visibilityState === "hidden") return;
    window.clearInterval(timer);
    timer = window.setInterval(tick, intervalMs);
    load();
  };
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

/**
 * A `tag` da última resposta, válida só enquanto a tela mostra exatamente o que
 * veio com ela: depois de enviar ou marcar como lida, o pedido compara tudo.
 */
export function pollTag() {
  let last: { marks: string; tag: string } | null = null;
  return {
    for: (marks: string) => (last?.marks === marks ? last.tag : undefined),
    keep(marks: string, tag: string | null) {
      last = tag === null ? null : { marks, tag };
    },
  };
}
