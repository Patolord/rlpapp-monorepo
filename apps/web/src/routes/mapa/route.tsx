import { createFileRoute, redirect } from "@tanstack/react-router";

import { DepartmentLayout } from "@/components/department-layout";

// O mapa fica fora de /engenharia por juntar obras e ponto, mas abre com a
// mesma permissão da área (obras.read). O mapa ocupa a área de conteúdo
// inteira (`fullBleed`).
export const Route = createFileRoute("/mapa")({
  beforeLoad: async ({ context }) => {
    if (!context.userId) {
      throw redirect({ to: "/" });
    }
  },
  component: () => <DepartmentLayout area="engenharia" fullBleed />,
});
