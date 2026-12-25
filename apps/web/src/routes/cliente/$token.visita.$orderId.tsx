import { createFileRoute, getRouteApi } from "@tanstack/react-router";

import { CustomerVisitPage } from "@/components/pagina-cliente/customer-visit-page";

// Pela rota, e não por `Route`: importar `Route` prende esta tela ao arquivo de entrada, que muda a cada deploy.
const route = getRouteApi("/cliente/$token/visita/$orderId");

// Pública: o link que o cliente recebe. Fora dos buscadores e sem mandar o
// endereço (que é a chave) para os sites que ele abrir a partir daqui.
export const Route = createFileRoute("/cliente/$token/visita/$orderId")({
  head: () => ({
    meta: [
      { title: "Relatório da visita | RLP Engenharia" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: Page,
});

function Page() {
  const { token, orderId } = route.useParams();
  return <CustomerVisitPage token={token} orderId={orderId} />;
}
