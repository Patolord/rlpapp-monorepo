declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /**
     * Página pública de texto: aberta direto pelo endereço, vai só o HTML e o
     * CSS dela, sem os scripts do app. Nada nela pode depender de JavaScript.
     */
    semScripts?: boolean;
  }
}

type StaticCandidate = {
  staticData: { semScripts?: boolean };
  status: string;
  _notFound?: boolean;
};

/**
 * Só no servidor: quem abre a página pública direto recebe HTML sem script, e
 * o React nunca a hidrata. Vindo de dentro do app, ela é uma tela como as outras.
 * Endereço inexistente abaixo dela (`/suporte/nada`) casa com a mesma rota, mas
 * é a página de "não encontrado" do app, com 404, CSS e scripts normais.
 */
export function isStaticDocument(matches: readonly StaticCandidate[]): boolean {
  if (typeof window !== "undefined") return false;
  if (matches.some((match) => match._notFound || match.status === "notFound")) return false;
  return matches.some((match) => match.staticData.semScripts === true);
}
