import { createFileRoute, getRouteApi } from "@tanstack/react-router";

import { CustomerPage } from "@/components/pagina-cliente/customer-page";
import { parseCustomerPageSearch } from "@/lib/engenharia/customer-page";

// Pela rota, e não por `Route`: importar `Route` prende esta tela ao arquivo de entrada, que muda a cada deploy.
const route = getRouteApi("/cliente/$token/");

// Pública: o link que o cliente recebe. Fora dos buscadores e sem mandar o
// endereço (que é a chave) para os sites que ele abrir a partir daqui.
export const Route = createFileRoute("/cliente/$token/")({
  validateSearch: parseCustomerPageSearch,
  head: () => ({
    meta: [
      { title: "Manutenção | RLP Engenharia" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: Page,
});

function Page() {
  const { token } = route.useParams();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  return (
    <CustomerPage
      token={token}
      search={search}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
