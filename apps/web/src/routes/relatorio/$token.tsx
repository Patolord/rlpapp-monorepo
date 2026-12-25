import { createFileRoute, getRouteApi } from "@tanstack/react-router";

import { CustomerReportPage } from "@/components/ordens-servico/customer-report-page";

// Pela rota, e não por `Route`: importar `Route` prende esta tela ao arquivo de entrada, que muda a cada deploy.
const route = getRouteApi("/relatorio/$token");

// Pública: o link que o cliente recebe. Fora dos buscadores e sem mandar o
// endereço (que é a chave) para os sites que ele abrir a partir daqui.
export const Route = createFileRoute("/relatorio/$token")({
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
  const { token } = route.useParams();
  return <CustomerReportPage token={token} />;
}
