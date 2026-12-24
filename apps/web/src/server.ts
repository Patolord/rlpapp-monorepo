import {
  StartServer,
  createStartHandler,
  defaultStreamHandler,
} from "@tanstack/react-start/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { isStaticDocument } from "@/lib/static-document";

// Página pública sem scripts (ver lib/static-document): HTML puro, sem os dados
// de hidratação que o handler padrão anexa ao fim do documento.
const fetch = createStartHandler((ctx) => {
  if (!isStaticDocument(ctx.router.state.matches)) return defaultStreamHandler(ctx);
  const html = renderToStaticMarkup(createElement(StartServer, { router: ctx.router }));
  return new Response(`<!DOCTYPE html>${html}`, { headers: ctx.responseHeaders });
});

export default { fetch };
