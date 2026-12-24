declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /**
     * Página pública de texto: aberta direto pelo endereço, vai só o HTML e o
     * CSS dela, sem os scripts do app. Nada nela pode depender de JavaScript.
     */
    semScripts?: boolean;
  }
}

/**
 * Só no servidor: quem abre a página pública direto recebe HTML sem script, e
 * o React nunca a hidrata. Vindo de dentro do app, ela é uma tela como as outras.
 */
export function isStaticDocument(
  matches: readonly { staticData: { semScripts?: boolean } }[]
): boolean {
  return typeof window === "undefined" && matches.some((match) => match.staticData.semScripts);
}
