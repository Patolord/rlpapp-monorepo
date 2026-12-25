import { createFileRoute, getRouteApi } from "@tanstack/react-router";

import { CustomerPlanPage } from "@/components/pagina-cliente/customer-plan-page";

// Pela rota, e não por `Route`: importar `Route` prende esta tela ao arquivo de entrada, que muda a cada deploy.
const route = getRouteApi("/cliente/$token/pmoc/$planId");

// Pública: o link que o cliente recebe. Fora dos buscadores e sem mandar o
// endereço (que é a chave) para os sites que ele abrir a partir daqui.
export const Route = createFileRoute("/cliente/$token/pmoc/$planId")({
  head: () => ({
    meta: [
      { title: "Relatório do PMOC | RLP Engenharia" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: Page,
});

function Page() {
  const { token, planId } = route.useParams();
  return <CustomerPlanPage token={token} planId={planId} />;
}
