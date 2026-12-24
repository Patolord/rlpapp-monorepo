/**
 * Arquivo estático que não existe mais no deploy (script de uma versão antiga,
 * `/sw.js`, ícone que robô ou iOS pede). Os que existem são servidos antes de chegar
 * à função; sem esta checagem cada pedido destes renderizaria a página 404 inteira.
 * Só `/assets/` e a raiz: nenhuma rota do app tem extensão no primeiro segmento.
 */
const MISSING_FILE =
  /^\/(?:assets\/.*|[^/]+\.(?:js|mjs|map|css|json|php|xml|txt|ico|png|jpe?g|svg|webp|woff2?|webmanifest))$/i;

export function isMissingStaticFile(pathname: string): boolean {
  return MISSING_FILE.test(pathname);
}
