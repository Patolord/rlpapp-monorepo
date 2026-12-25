import { api } from "@rlpapp/backend/convex/_generated/api";
import { distinctSiteName } from "@rlpapp/shared/manutencao/sites";
import { EmptyState, LoadingState } from "@rlpapp/ui/web";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { MapPinned, Plus, Search } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useCan } from "@/hooks/use-can";
import { usePackedQuery } from "@/hooks/use-packed-query";
import { searchProjects, searchSites, type SiteRow, type SiteView } from "@/lib/engenharia/sites";
import { cn } from "@/lib/utils";

import { ProjectsToReview } from "./projects-to-review";
import { SiteFormDialog } from "./site-form-dialog";

const EMPTY: Record<SiteView, { title: string; description?: string }> = {
  "em-uso": {
    title: "Nenhum local ainda",
    description:
      "O primeiro local de cada cliente aparece sozinho na primeira visita. Você também pode cadastrar aqui ou entregar uma obra concluída.",
  },
  obras: { title: "Nenhuma obra para conferir" },
  arquivados: { title: "Nenhum local arquivado" },
};

/** Os prédios em manutenção, separados das obras em construção. */
export function SitesPage({
  view,
  onViewChange,
}: {
  view: SiteView;
  onViewChange: (view: SiteView) => void;
}) {
  const canWrite = useCan("ordens.write");
  const canSeeProjects = useCan("obras.read");
  const sites = usePackedQuery(api.maintenanceSites.list, { archived: view === "arquivados" });
  const projects = useQuery(
    api.maintenanceSites.projectsToReview,
    canSeeProjects ? {} : "skip"
  );
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();

  const tabs: Array<{ value: SiteView; label: string; count?: number }> = [
    { value: "em-uso", label: "Em manutenção" },
    ...(canSeeProjects
      ? [{ value: "obras" as const, label: "Obras a conferir", count: projects?.length }]
      : []),
    { value: "arquivados", label: "Arquivados" },
  ];
  const shownSites = searchSites(sites ?? [], search);
  const shownProjects = searchProjects(projects ?? [], search);
  const loading = view === "obras" ? canSeeProjects && projects === undefined : sites === undefined;
  const shownCount = view === "obras" ? shownProjects.length : shownSites.length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Locais</h1>
          <p className="text-sm text-muted-foreground">
            Os prédios prontos que a manutenção atende.
            {canSeeProjects ? " O que ainda está em construção fica em Obras." : null}
          </p>
        </div>
        {canWrite ? (
          <Button onClick={() => setCreating(true)}>
            <Plus />
            Novo local
          </Button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Ver">
          {tabs.map((tab) => (
            <button
              key={tab.value}
              type="button"
              aria-pressed={view === tab.value}
              onClick={() => onViewChange(tab.value)}
              className={cn(
                "inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                view === tab.value
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-card hover:bg-muted"
              )}
            >
              {tab.label}
              {tab.count === undefined ? null : (
                <span
                  className={cn(
                    "rounded-full px-1.5 text-xs tabular-nums",
                    view === tab.value ? "bg-primary-foreground/20" : "bg-muted"
                  )}
                >
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar cliente, local ou endereço"
            aria-label="Buscar local"
            className="pl-8"
          />
        </div>
      </div>

      {loading ? (
        <LoadingState />
      ) : shownCount === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={<MapPinned />}
            {...(search.trim()
              ? { title: "Nada com essa busca", description: "Tente outro nome ou endereço." }
              : EMPTY[view])}
          />
        </div>
      ) : view === "obras" ? (
        <ProjectsToReview projects={shownProjects} />
      ) : (
        <SitesTable sites={shownSites} />
      )}

      {creating ? (
        <SiteFormDialog
          onSaved={(siteId) =>
            void navigate({ to: "/engenharia/locais/$siteId", params: { siteId } })
          }
          onClose={() => setCreating(false)}
        />
      ) : null}
    </div>
  );
}

function SitesTable({ sites }: { sites: SiteRow[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Local</TableHead>
            <TableHead>Endereço</TableHead>
            <TableHead>Contratado</TableHead>
            <TableHead>Última visita</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sites.map((site) => (
            <TableRow key={site._id}>
              <TableCell className="max-w-72">
                <Link
                  to="/engenharia/locais/$siteId"
                  params={{ siteId: site._id }}
                  className="block truncate font-medium text-primary hover:underline"
                >
                  {site.name}
                </Link>
                {distinctSiteName({ customerName: site.customerName, siteName: site.name }) ? (
                  <span className="block truncate text-xs text-muted-foreground">
                    {site.customerName}
                  </span>
                ) : null}
              </TableCell>
              <TableCell className="max-w-80">
                <span className="block truncate">{site.address ?? "–"}</span>
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap gap-1">
                  {site.hasRoutine ? <Badge variant="success">Preventiva</Badge> : null}
                  {site.hasPlan ? <Badge variant="success">PMOC</Badge> : null}
                  {site.hasRoutine || site.hasPlan ? null : (
                    <span className="text-muted-foreground">Só chamados</span>
                  )}
                </div>
              </TableCell>
              <TableCell className="whitespace-nowrap tabular-nums">
                {site.lastVisitAt
                  ? new Date(site.lastVisitAt).toLocaleDateString("pt-BR")
                  : "Nenhuma ainda"}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
