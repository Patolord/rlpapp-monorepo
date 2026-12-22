import { createFileRoute } from "@tanstack/react-router";

import { DirectorHome } from "@/components/diretoria/director-home";

export const Route = createFileRoute("/app/")({
  component: DirectorHome,
});
