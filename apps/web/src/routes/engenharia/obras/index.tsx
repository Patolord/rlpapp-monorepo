import { api } from "@rlpapp/backend/convex/_generated/api";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Building2, Plus, Layers, ChevronRight } from "lucide-react";
import { EmptyState as EmptyStateBlock } from "@rlpapp/ui/web";

import { AuthShell } from "@/components/auth-shell";
import { BatchesWithoutProjectCard } from "@/components/engenharia/batches-without-project-card";
import { ProjectFormDialog } from "@/components/engenharia/project-form-dialog";
import { useCan } from "@/hooks/use-can";
import { usePackedQuery } from "@/hooks/use-packed-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { obraLinkSlug } from "@/lib/engenharia/obra-paths";

export const Route = createFileRoute("/engenharia/obras/")({
  component: () => (
    <AuthShell>
      <ObrasPage />
    </AuthShell>
  ),
});

type ProjectSummary = {
  _id: string;
  slug: string;
  name: string;
  legacyNumber: number | null;
  customerName: string | null;
  floors: { number: number; label: string }[];
  createdAt: number;
  totalItems: number;
  installedItems: number;
  unitCount: number;
};

function ObrasPage() {
  const canCreate = useCan("obras.gestao");
  const projects = usePackedQuery(api.projects.list, {});

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">Obras</h1>
          <p className="text-sm text-muted-foreground">
            Acompanhe o avanço das instalações prédio por prédio.
          </p>
        </div>
        {canCreate && (
          <ProjectFormDialog
            trigger={
              <Button>
                <Plus />
                Nova obra
              </Button>
            }
          />
        )}
      </div>

      {projects === undefined ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Card key={i} className="h-44 animate-pulse" />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((project) => (
            <ProjectCard key={project._id} project={project} />
          ))}
        </div>
      )}

      {/* Lotes de etiquetas legados sem obra: só aparece enquanto existirem. */}
      <BatchesWithoutProjectCard />
    </div>
  );
}

function EmptyState() {
  const canCreate = useCan("obras.gestao");
  return (
    <Card>
      <EmptyStateBlock
        icon={<Building2 />}
        title="Nenhuma obra cadastrada"
        description="Crie a primeira obra para montar o prédio e acompanhar o que já foi instalado em cada andar."
        action={
          canCreate ? (
            <ProjectFormDialog
              trigger={
                <Button>
                  <Plus />
                  Criar primeira obra
                </Button>
              }
            />
          ) : undefined
        }
      />
    </Card>
  );
}

function ProjectCard({ project }: { project: ProjectSummary }) {
  const pct =
    project.totalItems === 0
      ? 0
      : Math.round((project.installedItems / project.totalItems) * 100);
  const date = new Date(project.createdAt).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

  return (
    <Link
      to="/engenharia/obras/$obraSlug"
      params={{ obraSlug: obraLinkSlug(project) }}
      className="group block"
    >
      <Card className="h-full transition-shadow group-hover:shadow-md">
        <CardContent className="flex h-full flex-col gap-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <h2 className="truncate text-lg font-semibold">
                {project.legacyNumber ? `#${project.legacyNumber} · ` : ""}
                {project.name}
              </h2>
              {project.customerName && (
                <p className="truncate text-sm text-muted-foreground">
                  {project.customerName}
                </p>
              )}
              <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <Layers className="size-3.5" />
                {project.floors.length} andar
                {project.floors.length === 1 ? "" : "es"} ·{" "}
                {project.unitCount} aptos · {date}
              </p>
            </div>
            <ChevronRight className="size-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </div>

          <div className="mt-auto space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="text-sm text-muted-foreground">Instalados</span>
              <span className="text-sm font-semibold tabular-nums">
                {project.installedItems}/{project.totalItems}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full w-full rounded-full bg-primary transition-transform duration-300 ease-snappy motion-reduce:transition-none"
                style={{ transform: `translateX(${pct - 100}%)` }}
              />
            </div>
            <p className="text-right text-xs text-muted-foreground tabular-nums">
              {pct}% concluído
            </p>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}
